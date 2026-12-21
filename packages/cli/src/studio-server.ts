import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { exportStandalonePlayer } from "@openrig/renderer-webgl";
import { OpenRigProject, validateProject } from "@openrig/spec";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
};

function findEditorDistDir(): string {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  return resolve(__dirname, "../../editor/dist");
}

export function startStudioServer(projectDir: string, port = 4173): void {
  const absProj = resolve(projectDir);
  const rigPath = resolve(absProj, "rig.json");
  if (!existsSync(rigPath)) {
    throw new Error(`rig.json not found in ${absProj}`);
  }
  const editorDist = findEditorDistDir();
  if (!existsSync(resolve(editorDist, "index.html"))) {
    throw new Error(`Editor build not found at ${editorDist}. Run "pnpm -r build" first.`);
  }

  let suppressWatchUntil = 0;

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === "/api/project" && req.method === "GET") {
      try {
        const text = readFileSync(rigPath, "utf-8");
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(text);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: String(err) }));
      }
      return;
    }

    if (pathname === "/api/project" && req.method === "PUT") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as OpenRigProject;
          const v = validateProject(parsed);
          if (!v.ok) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify(v));
            return;
          }
          suppressWatchUntil = Date.now() + 400;
          writeFileSync(rigPath, JSON.stringify(parsed, null, 2), "utf-8");
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        } catch (err) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: String(err) }));
        }
      });
      return;
    }

    if (pathname === "/api/export" && req.method === "POST") {
      const outDir = resolve(absProj, "dist-player");
      mkdirSync(outDir, { recursive: true });
      const result = exportStandalonePlayer(absProj, outDir);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
      return;
    }

    if (pathname.startsWith("/project/")) {
      const rel = pathname.slice("/project/".length);
      const target = resolve(absProj, rel);
      if (!target.startsWith(absProj) || !existsSync(target) || statSync(target).isDirectory()) {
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
    let target = join(editorDist, fileRel);
    if (!target.startsWith(editorDist) || !existsSync(target) || statSync(target).isDirectory()) {
      target = join(editorDist, "index.html");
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
  watch(absProj, (eventType, filename) => {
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

  server.listen(port, "127.0.0.1", () => {
    console.log(`OpenRig Studio listening at http://127.0.0.1:${port}`);
    console.log(`Watching project: ${rigPath}`);
  });
}
