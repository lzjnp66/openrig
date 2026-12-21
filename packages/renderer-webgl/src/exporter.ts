import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OpenRigProject } from "@openrig/spec";

export function exportStandalonePlayer(
  projectDir: string,
  outputDir: string,
): { outputDir: string; files: string[] } {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const bundlePath = resolve(__dirname, "./browser-bundle.js");
  if (!existsSync(bundlePath)) {
    throw new Error(`Missing browser bundle at ${bundlePath}. Run build first.`);
  }

  const rigPath = resolve(projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;

  const absOut = resolve(outputDir);
  mkdirSync(absOut, { recursive: true });
  cpSync(rigPath, resolve(absOut, "rig.json"));

  const srcAssets = resolve(projectDir, "assets");
  if (existsSync(srcAssets)) {
    cpSync(srcAssets, resolve(absOut, "assets"), { recursive: true });
  }

  const bundleSrc = readFileSync(bundlePath, "utf-8");
  writeFileSync(resolve(absOut, "player.js"), bundleSrc, "utf-8");

  const assetEntries: Record<string, string> = {};
  for (const [id, def] of Object.entries(project.assets)) {
    assetEntries[id] = `./${def.path}`;
  }

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${project.meta.name} — OpenRig Player</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #141619;
      color: #eceff4;
      font-family: system-ui, -apple-system, sans-serif;
    }
    body.transparent { background: transparent; }
    #stage {
      width: 100%;
      height: 100%;
      display: block;
    }
    #hud {
      position: fixed;
      right: 16px;
      bottom: 16px;
      display: flex;
      gap: 8px;
      align-items: center;
      background: rgba(28, 31, 36, 0.85);
      border: 1px solid #2e333d;
      padding: 6px 10px;
      border-radius: 6px;
      font-size: 12px;
    }
    body.transparent #hud { display: none; }
    button {
      background: #252931;
      color: #eceff4;
      border: 1px solid #3a404c;
      border-radius: 4px;
      padding: 4px 10px;
      cursor: pointer;
    }
    button:hover { border-color: #38bdf8; }
  </style>
</head>
<body>
  <canvas id="stage"></canvas>
  <div id="hud">
    <span id="status">视线跟随已开启</span>
    <button id="toggle">暂停跟随</button>
  </div>
  <script src="./player.js"></script>
  <script>
    (async () => {
      const params = new URLSearchParams(location.search);
      const transparent = params.get("transparent") === "1";
      if (transparent) document.body.classList.add("transparent");

      const canvas = document.getElementById("stage");
      const resize = () => {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
        canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
      };
      resize();
      window.addEventListener("resize", resize);

      const rigResp = await fetch("./rig.json");
      const project = await rigResp.json();
      const assetUrls = ${JSON.stringify(assetEntries)};

      const player = await window.OpenRigPlayer.createEmbeddedPlayer(canvas, {
        project,
        assetUrls,
        transparent,
      });

      const statusEl = document.getElementById("status");
      const btn = document.getElementById("toggle");
      let tracking = true;
      const loop = player.startLiveLoop({
        transparent,
        onStatus: (text) => { statusEl.textContent = text; },
      });
      btn.addEventListener("click", () => {
        tracking = !tracking;
        loop.setTracking(tracking);
        btn.textContent = tracking ? "暂停跟随" : "开启跟随";
      });
    })();
  </script>
</body>
</html>
`;
  writeFileSync(resolve(absOut, "index.html"), html, "utf-8");

  return {
    outputDir: absOut,
    files: ["index.html", "player.js", "rig.json", "assets/"],
  };
}
