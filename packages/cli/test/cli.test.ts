import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createDemoProject } from "@openrig/core/demo";
import { OpenRigProject, SCHEMA_VERSION } from "@openrig/spec";
import { runCli } from "../src/commands.js";
import { isWithinDir, startStudioServer, StudioServerHandle } from "../src/studio-server.js";

function makeTinyPngBuffer(): Buffer {
  // Minimal valid 1x1 RGBA PNG
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
}

function rawHttpGet(port: number, path: string): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolveReq, rejectReq) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        method: "GET",
        path,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolveReq({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on("error", rejectReq);
    req.end();
  });
}

function connectWs(url: string): Promise<WebSocket> {
  return new Promise((resolveWs, rejectWs) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.terminate();
      rejectWs(new Error("WebSocket connect timeout"));
    }, 2000);
    ws.once("open", () => {
      clearTimeout(timer);
      resolveWs(ws);
    });
    ws.once("error", (err) => {
      clearTimeout(timer);
      rejectWs(err);
    });
  });
}

function waitForWsMessage(ws: WebSocket, timeoutMs = 2000): Promise<unknown> {
  return new Promise((resolveMsg, rejectMsg) => {
    const timer = setTimeout(() => {
      ws.off("message", onMessage);
      rejectMsg(new Error("Timed out waiting for WS message"));
    }, timeoutMs);
    const onMessage = (data: Buffer | string) => {
      clearTimeout(timer);
      ws.off("message", onMessage);
      resolveMsg(JSON.parse(data.toString()));
    };
    ws.on("message", onMessage);
  });
}

describe("@openrig/cli & studio-server", () => {
  const tempDirs: string[] = [];
  const servers: StudioServerHandle[] = [];

  function makeTempDir(prefix = "openrig-cli-test-"): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop();
      if (srv) await srv.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("isWithinDir prevents sibling-prefix and traversal bypasses while allowing ..foo.png", () => {
    const root = resolve(tmpdir(), "openrig-root");
    expect(isWithinDir(root, resolve(root, "assets/layers/head.png"))).toBe(true);
    expect(isWithinDir(root, resolve(root, "..foo.png"))).toBe(true);
    expect(isWithinDir(root, root)).toBe(false);
    expect(isWithinDir(root, resolve(root, ".."))).toBe(false);
    expect(isWithinDir(root, resolve(root, "../secret.txt"))).toBe(false);
    expect(isWithinDir(root, `${root}-sibling/secret.txt`)).toBe(false);
  });

  it("supports validate, migrate, and demo/import --auto-rig CLI flows", async () => {
    const tmp = makeTempDir();
    const demoDir = join(tmp, "demo-raw-auto");
    const pngInDir = join(tmp, "png-in");
    const pngOutDir = join(tmp, "png-proj");
    mkdirSync(pngInDir, { recursive: true });
    writeFileSync(join(pngInDir, "head.png"), makeTinyPngBuffer());
    writeFileSync(join(pngInDir, "mouth.png"), makeTinyPngBuffer());

    expect(await runCli(["demo", demoDir, "--raw", "--auto-rig"])).toBe(0);
    const demoProj = JSON.parse(readFileSync(join(demoDir, "rig.json"), "utf-8")) as OpenRigProject;
    expect(demoProj.modifiers.length).toBeGreaterThan(0);

    expect(await runCli(["import", pngInDir, "-o", pngOutDir, "--auto-rig"])).toBe(0);
    const pngProj = JSON.parse(readFileSync(join(pngOutDir, "rig.json"), "utf-8")) as OpenRigProject;
    expect(pngProj.modifiers.some((m) => m.type === "lip_sync")).toBe(true);

    // Validate valid project -> exit code 0
    expect(await runCli(["validate", pngOutDir, "--json"])).toBe(0);

    // Break rig.json -> validate exits code 1
    const brokenDir = join(tmp, "broken");
    mkdirSync(brokenDir, { recursive: true });
    const broken = structuredClone(pngProj);
    broken.nodes.push({
      ...broken.nodes[0],
      id: "broken_missing_parent",
      parentId: "non_existent_parent",
    });
    writeFileSync(join(brokenDir, "rig.json"), JSON.stringify(broken, null, 2), "utf-8");
    expect(await runCli(["validate", brokenDir])).toBe(1);

    // Migrate v0.1 and v0.2 projects to current schemaVersion (--out and in-place)
    const v1Dir = join(tmp, "v1-proj");
    mkdirSync(v1Dir, { recursive: true });
    const v1Proj = structuredClone(pngProj) as unknown as Record<string, unknown>;
    v1Proj.schemaVersion = "0.1.0";
    delete v1Proj.glue;
    writeFileSync(join(v1Dir, "rig.json"), JSON.stringify(v1Proj, null, 2), "utf-8");

    const migratedOut = join(tmp, "v3-out", "rig.json");
    expect(await runCli(["migrate", v1Dir, "--out", migratedOut])).toBe(0);
    const outObj = JSON.parse(readFileSync(migratedOut, "utf-8")) as OpenRigProject;
    expect(outObj.schemaVersion).toBe(SCHEMA_VERSION);
    expect(outObj.glue).toEqual([]);

    expect(await runCli(["migrate", v1Dir])).toBe(0);
    const inPlaceObj = JSON.parse(readFileSync(join(v1Dir, "rig.json"), "utf-8")) as OpenRigProject;
    expect(inPlaceObj.schemaVersion).toBe(SCHEMA_VERSION);
    expect(inPlaceObj.glue).toEqual([]);

    const v2Dir = join(tmp, "v2-proj");
    mkdirSync(v2Dir, { recursive: true });
    const v2Proj = structuredClone(pngProj) as unknown as Record<string, unknown>;
    v2Proj.schemaVersion = "0.2.0";
    writeFileSync(join(v2Dir, "rig.json"), JSON.stringify(v2Proj, null, 2), "utf-8");
    const migratedV2Out = join(tmp, "v2-to-v3", "rig.json");
    expect(await runCli(["migrate", v2Dir, "--out", migratedV2Out])).toBe(0);
    const v2OutObj = JSON.parse(readFileSync(migratedV2Out, "utf-8")) as OpenRigProject;
    expect(v2OutObj.schemaVersion).toBe(SCHEMA_VERSION);
    expect(v2OutObj.glue).toEqual(pngProj.glue);

    // Export standalone player in --single-file mode (directory and explicit .html path)
    const singleDir = join(tmp, "single-dir");
    expect(await runCli(["export", pngOutDir, "-o", singleDir, "--single-file"])).toBe(0);
    expect(existsSync(join(singleDir, "index.html"))).toBe(true);
    expect(existsSync(join(singleDir, "player.js"))).toBe(false);
    expect(existsSync(join(singleDir, "rig.json"))).toBe(false);
    expect(readFileSync(join(singleDir, "index.html"), "utf-8")).not.toContain('fetch("./rig.json")');

    const singleFileHtml = join(tmp, "standalone.html");
    expect(await runCli(["export", pngOutDir, "-o", singleFileHtml, "--single-file"])).toBe(0);
    expect(existsSync(singleFileHtml)).toBe(true);
    expect(readFileSync(singleFileHtml, "utf-8")).toContain("data:image/png;base64,");
  });

  it("serves studio HTTP/WS endpoints, rejects path traversal, suppresses PUT echo, and broadcasts apply/import-bundle", async () => {
    const tmp = makeTempDir();
    const projDir = join(tmp, "proj");
    const siblingDir = join(tmp, "proj-sibling");
    mkdirSync(projDir, { recursive: true });
    mkdirSync(siblingDir, { recursive: true });
    writeFileSync(join(tmp, "secret.txt"), "top-secret");
    writeFileSync(join(siblingDir, "secret.txt"), "sibling-secret");

    const bundle = createDemoProject({ rigged: true });
    for (const [rel, buf] of Object.entries(bundle.files)) {
      const dst = resolve(projDir, rel);
      mkdirSync(resolve(dst, ".."), { recursive: true });
      writeFileSync(dst, buf);
    }
    writeFileSync(join(projDir, "..foo.png"), makeTinyPngBuffer());
    writeFileSync(join(projDir, "rig.json"), JSON.stringify(bundle.project, null, 2), "utf-8");

    const srv = await startStudioServer(projDir, 0);
    servers.push(srv);
    expect(srv.port).toBeGreaterThan(0);

    // Path traversal & sibling-prefix checks via raw HTTP (no client URL normalization)
    const trav1 = await rawHttpGet(srv.port, "/project/../secret.txt");
    expect(trav1.status).toBe(404);
    const trav2 = await rawHttpGet(srv.port, "/project/%2e%2e/secret.txt");
    expect(trav2.status).toBe(404);
    const trav3 = await rawHttpGet(srv.port, "/project/../proj-sibling/secret.txt");
    expect(trav3.status).toBe(404);
    const dotFile = await rawHttpGet(srv.port, "/project/..foo.png");
    expect(dotFile.status).toBe(200);
    expect(dotFile.body.byteLength).toBeGreaterThan(0);

    // GET /api/project & GET /api/validate
    const getProjRes = await fetch(`${srv.url}/api/project`);
    expect(getProjRes.status).toBe(200);
    const loadedProj = (await getProjRes.json()) as OpenRigProject;
    expect(loadedProj.meta.name).toBe(bundle.project.meta.name);

    const valRes = await fetch(`${srv.url}/api/validate`);
    expect(valRes.status).toBe(200);
    const valBody = (await valRes.json()) as { ok: boolean; errors: unknown[] };
    expect(valBody.ok).toBe(true);

    // Connect WS client
    const ws = await connectWs(`ws://127.0.0.1:${srv.port}/ws`);
    try {
      const wsMessages: unknown[] = [];
      const collectListener = (data: Buffer | string) => {
        wsMessages.push(JSON.parse(data.toString()));
      };
      ws.on("message", collectListener);

      // PUT /api/project accepts v0.1, migrates to v0.2, and does NOT broadcast project_updated
      const v1Payload = structuredClone(loadedProj) as unknown as Record<string, unknown>;
      v1Payload.schemaVersion = "0.1.0";
      delete v1Payload.glue;
      const putRes = await fetch(`${srv.url}/api/project`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(v1Payload),
      });
      expect(putRes.status).toBe(200);
      const putJson = (await putRes.json()) as { ok: boolean };
      expect(putJson.ok).toBe(true);

      // Wait past the 80ms file watcher debounce to assert no WS self-echo arrived
      await new Promise((r) => setTimeout(r, 220));
      expect(wsMessages).toHaveLength(0);
      ws.off("message", collectListener);

      const savedAfterPut = JSON.parse(
        readFileSync(join(projDir, "rig.json"), "utf-8"),
      ) as OpenRigProject;
      expect(savedAfterPut.schemaVersion).toBe(SCHEMA_VERSION);
      expect(savedAfterPut.glue).toEqual([]);

      // POST /api/apply updates rig.json & broadcasts WS project_updated
      const msgPromise = waitForWsMessage(ws);
      const applyRes = await fetch(`${srv.url}/api/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ops: [{ op: "update_meta", name: "Studio Updated Demo" }],
        }),
      });
      expect(applyRes.status).toBe(200);
      const applyBody = (await applyRes.json()) as {
        applied: boolean;
        inverseOps: unknown[];
        validation: { ok: boolean };
      };
      expect(applyBody.applied).toBe(true);
      expect(applyBody.inverseOps).toHaveLength(1);
      expect(applyBody.validation.ok).toBe(true);

      const wsMsg = (await msgPromise) as { type: string; project: OpenRigProject };
      expect(wsMsg.type).toBe("project_updated");
      expect(wsMsg.project.meta.name).toBe("Studio Updated Demo");

      // POST /api/import-bundle rejects path traversal asset with HTTP 400
      const badBundleProj = structuredClone(savedAfterPut);
      badBundleProj.assets.head = {
        ...badBundleProj.assets.head,
        path: "../escaped.png",
      };
      const badImportRes = await fetch(`${srv.url}/api/import-bundle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project: badBundleProj,
          assets: {
            head: `data:image/png;base64,${makeTinyPngBuffer().toString("base64")}`,
          },
        }),
      });
      expect(badImportRes.status).toBe(400);
      expect(existsSync(join(tmp, "escaped.png"))).toBe(false);

      // POST /api/import-bundle persists valid PNG + project and broadcasts WS update
      const tinyPng = makeTinyPngBuffer();
      const importProj = structuredClone(savedAfterPut);
      importProj.meta.name = "Imported Bundle Portrait";
      importProj.assets.custom_badge = {
        path: "assets/layers/custom_badge.png",
        width: 1,
        height: 1,
      };
      importProj.nodes.push({
        id: "custom_badge",
        type: "mesh",
        name: "Custom Badge",
        parentId: "head",
        assetId: "custom_badge",
        semanticRole: "accessory",
        position: [10, 10],
        pivot: [0.5, 0.5],
        rotation: 0,
        scale: [1, 1],
        zDepth: 0.8,
        drawOrder: 999,
        opacity: 1,
        visible: true,
        blendMode: "normal",
        meshSpec: { kind: "grid", cols: 2, rows: 2 },
      });

      const importMsgPromise = waitForWsMessage(ws);
      const importRes = await fetch(`${srv.url}/api/import-bundle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project: importProj,
          assets: {
            custom_badge: `data:image/png;base64,${tinyPng.toString("base64")}`,
          },
        }),
      });
      expect(importRes.status).toBe(200);
      const importBody = (await importRes.json()) as {
        ok: boolean;
        project: OpenRigProject;
        assetUrls: Record<string, string>;
      };
      expect(importBody.ok).toBe(true);
      expect(importBody.assetUrls.custom_badge).toBe("/project/assets/layers/custom_badge.png");
      expect(readFileSync(join(projDir, "assets", "layers", "custom_badge.png"))).toEqual(tinyPng);

      const importWsMsg = (await importMsgPromise) as { type: string; project: OpenRigProject };
      expect(importWsMsg.type).toBe("project_updated");
      expect(importWsMsg.project.meta.name).toBe("Imported Bundle Portrait");
    } finally {
      ws.close();
    }
  });
});
