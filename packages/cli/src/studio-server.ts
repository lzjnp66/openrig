import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync } from "node:fs";
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { exportStandalonePlayer } from "@openrig/renderer-webgl";
import {
  OpenRigProject,
  SceneOp,
  SceneOpSchema,
  applyOperations,
  migrateProject,
  validateProject,
} from "@openrig/spec";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
};

export interface StudioServerHandle {
  port: number;
  url: string;
  close: () => Promise<void>;
}

export function isWithinDir(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function findEditorDistDir(): string {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  return resolve(__dirname, "../../editor/dist");
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf-8");
        resolveBody(JSON.parse(text));
      } catch (err) {
        rejectBody(err);
      }
    });
    req.on("error", rejectBody);
  });
}

export function startStudioServer(
  projectDir: string,
  port = 4173,
  _options?: { open?: boolean },
): Promise<StudioServerHandle> {
  const absProj = resolve(projectDir);
  const rigPath = resolve(absProj, "rig.json");
  if (!existsSync(rigPath)) {
    return Promise.reject(new Error(`rig.json not found in ${absProj}`));
  }
  const editorDist = findEditorDistDir();
  if (!existsSync(resolve(editorDist, "index.html"))) {
    return Promise.reject(
      new Error(`Editor build not found at ${editorDist}. Run "pnpm -r build" first.`),
    );
  }

  let suppressWatchUntil = 0;

  const server = createServer(async (req, res) => {
    const rawPath = (req.url ?? "/").split("?")[0];
    let pathname: string;
    try {
      pathname = decodeURIComponent(rawPath);
    } catch {
      res.writeHead(400);
      res.end("Bad request");
      return;
    }

    if (pathname === "/api/project" && req.method === "GET") {
      try {
        const text = readFileSync(rigPath, "utf-8");
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(text);
      } catch (err) {
        sendJson(res, 500, { error: String(err) });
      }
      return;
    }

    if (pathname === "/api/project" && req.method === "PUT") {
      try {
        const parsed = await readJsonBody(req);
        const vRaw = validateProject(parsed);
        if (!vRaw.ok) {
          sendJson(res, 400, vRaw);
          return;
        }
        const migrated = migrateProject(parsed);
        const vMigrated = validateProject(migrated);
        if (!vMigrated.ok) {
          sendJson(res, 400, vMigrated);
          return;
        }
        suppressWatchUntil = Date.now() + 400;
        writeFileSync(rigPath, JSON.stringify(migrated, null, 2), "utf-8");
        suppressWatchUntil = Date.now() + 400;
        // Intentionally do NOT broadcast project_updated on PUT /api/project
        // to prevent WS self-echo races on the saving browser tab.
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 400, { error: String(err) });
      }
      return;
    }

    if (pathname === "/api/validate" && req.method === "GET") {
      try {
        const raw = JSON.parse(readFileSync(rigPath, "utf-8")) as unknown;
        sendJson(res, 200, validateProject(raw));
      } catch (err) {
        sendJson(res, 500, { error: String(err) });
      }
      return;
    }

    if (pathname === "/api/apply" && req.method === "POST") {
      try {
        const body = (await readJsonBody(req)) as { ops?: unknown } | null;
        if (!body || !Array.isArray(body.ops)) {
          sendJson(res, 400, { applied: false, error: "Request body must contain ops: SceneOp[]" });
          return;
        }
        const parsedOps: SceneOp[] = [];
        for (const item of body.ops) {
          const opRes = SceneOpSchema.safeParse(item);
          if (!opRes.success) {
            sendJson(res, 400, { applied: false, error: opRes.error.message });
            return;
          }
          parsedOps.push(opRes.data);
        }

        const current = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
        const { project: next, inverseOps, warnings } = applyOperations(current, parsedOps);
        const validation = validateProject(next);
        if (!validation.ok) {
          sendJson(res, 400, { applied: false, inverseOps: [], warnings, validation });
          return;
        }

        suppressWatchUntil = Date.now() + 400;
        writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
        suppressWatchUntil = Date.now() + 400;
        broadcast({ type: "project_updated", eventType: "apply", project: next });
        sendJson(res, 200, { applied: true, inverseOps, warnings, validation });
      } catch (err) {
        sendJson(res, 400, { applied: false, error: String(err) });
      }
      return;
    }

    if (pathname === "/api/import-bundle" && req.method === "POST") {
      try {
        const body = (await readJsonBody(req)) as { project?: unknown; assets?: unknown } | null;
        if (!body || typeof body !== "object") {
          sendJson(res, 400, { ok: false, error: "Invalid import-bundle payload" });
          return;
        }
        const vRaw = validateProject(body.project);
        if (!vRaw.ok) {
          sendJson(res, 400, vRaw);
          return;
        }
        const migrated = migrateProject(body.project);
        const vMigrated = validateProject(migrated);
        if (!vMigrated.ok) {
          sendJson(res, 400, vMigrated);
          return;
        }

        if (
          body.assets !== undefined &&
          (typeof body.assets !== "object" || body.assets === null || Array.isArray(body.assets))
        ) {
          sendJson(res, 400, { ok: false, error: "assets must be a Record<string, string>" });
          return;
        }
        const assetPayloads = (body.assets ?? {}) as Record<string, unknown>;

        // Validate every asset path before writing any bytes to disk
        for (const def of Object.values(migrated.assets)) {
          const targetPath = resolve(absProj, def.path);
          if (!isWithinDir(absProj, targetPath)) {
            sendJson(res, 400, {
              ok: false,
              error: `Asset path escapes project directory: ${def.path}`,
            });
            return;
          }
        }
        for (const [assetId, dataUrl] of Object.entries(assetPayloads)) {
          const def = migrated.assets[assetId];
          if (!def) {
            sendJson(res, 400, {
              ok: false,
              error: `Asset "${assetId}" not declared in project.assets`,
            });
            return;
          }
          if (typeof dataUrl !== "string") {
            sendJson(res, 400, {
              ok: false,
              error: `Asset "${assetId}" data must be a base64 string`,
            });
            return;
          }
          const targetPath = resolve(absProj, def.path);
          if (!isWithinDir(absProj, targetPath)) {
            sendJson(res, 400, {
              ok: false,
              error: `Asset path escapes project directory: ${def.path}`,
            });
            return;
          }
        }

        for (const [assetId, dataUrl] of Object.entries(assetPayloads)) {
          const def = migrated.assets[assetId];
          const targetPath = resolve(absProj, def.path);
          const base64 = (dataUrl as string).replace(/^data:[^;]+;base64,/i, "");
          const buf = Buffer.from(base64, "base64");
          mkdirSync(dirname(targetPath), { recursive: true });
          writeFileSync(targetPath, buf);
        }

        const assetUrls: Record<string, string> = {};
        for (const [assetId, def] of Object.entries(migrated.assets)) {
          assetUrls[assetId] = `/project/${def.path.replace(/^\/+/, "")}`;
        }

        suppressWatchUntil = Date.now() + 400;
        writeFileSync(rigPath, JSON.stringify(migrated, null, 2), "utf-8");
        suppressWatchUntil = Date.now() + 400;
        broadcast({ type: "project_updated", eventType: "import-bundle", project: migrated });
        sendJson(res, 200, { ok: true, project: migrated, assetUrls });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err) });
      }
      return;
    }

    if (pathname === "/api/export" && req.method === "POST") {
      try {
        const reqUrl = new URL(req.url ?? "/api/export", "http://127.0.0.1");
        const singleFile = reqUrl.searchParams.get("singleFile") === "1";
        const outDir = resolve(absProj, "dist-player");
        mkdirSync(outDir, { recursive: true });
        const result = exportStandalonePlayer(absProj, outDir, { singleFile });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 500, { error: String(err) });
      }
      return;
    }

    if (pathname.startsWith("/project/")) {
      const rel = pathname.slice("/project/".length);
      const target = resolve(absProj, rel);
      if (!isWithinDir(absProj, target) || !existsSync(target) || statSync(target).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[extname(target).toLowerCase()] ?? "application/octet-stream" });
      res.end(readFileSync(target));
      return;
    }

    // Serve built editor static assets
    const fileRel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    let target = resolve(editorDist, fileRel);
    if (!isWithinDir(editorDist, target) || !existsSync(target) || statSync(target).isDirectory()) {
      target = resolve(editorDist, "index.html");
    }
    res.writeHead(200, { "Content-Type": MIME[extname(target).toLowerCase()] ?? "application/octet-stream" });
    res.end(readFileSync(target));
  });

  const wss = new WebSocketServer({ server, path: "/ws" });
  const broadcast = (msg: object) => {
    const raw = JSON.stringify(msg);
    for (const client of wss.clients) {
      if (client.readyState === 1) client.send(raw);
    }
  };

  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(absProj, (eventType, filename) => {
    if (filename && filename !== "rig.json") return;
    if (Date.now() < suppressWatchUntil) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const text = readFileSync(rigPath, "utf-8");
        const project = JSON.parse(text) as OpenRigProject;
        broadcast({ type: "project_updated", eventType, project });
      } catch {
        // Ignore transient partial writes
      }
    }, 80);
  });

  return new Promise<StudioServerHandle>((resolveStart, rejectStart) => {
    let settled = false;
    let closePromise: Promise<void> | null = null;

    const cleanup = (): Promise<void> => {
      if (closePromise) return closePromise;
      closePromise = new Promise<void>((resolveClose) => {
        clearTimeout(timer);
        try {
          watcher.close();
        } catch {
          // ignore
        }
        for (const client of wss.clients) {
          try {
            client.terminate();
          } catch {
            // ignore
          }
        }
        wss.close(() => {
          server.closeAllConnections?.();
          server.close(() => {
            resolveClose();
          });
        });
      });
      return closePromise;
    };

    server.on("error", (err) => {
      if (!settled) {
        settled = true;
        void cleanup().finally(() => rejectStart(err));
      }
    });

    server.listen(port, "127.0.0.1", () => {
      if (settled) return;
      settled = true;
      const addr = server.address();
      const actualPort = typeof addr === "object" && addr !== null ? addr.port : port;
      const url = `http://127.0.0.1:${actualPort}`;
      console.log(`OpenRig Studio listening at ${url}`);
      console.log(`Watching project: ${rigPath}`);
      resolveStart({
        port: actualPort,
        url,
        close: cleanup,
      });
    });
  });
}
