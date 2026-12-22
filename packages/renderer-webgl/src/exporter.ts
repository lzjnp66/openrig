import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OpenRigProject } from "@openrig/spec";

export function escapeEmbeddedJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function exportStandalonePlayer(
  projectDir: string,
  outputDir: string,
): { outputDir: string; files: string[] } {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const localBundle = resolve(__dirname, "./browser-bundle.js");
  const distBundle = resolve(__dirname, "../dist/browser-bundle.js");
  const bundlePath = existsSync(localBundle) ? localBundle : distBundle;
  if (!existsSync(bundlePath)) {
    throw new Error(`Missing browser bundle at ${localBundle}. Run build first.`);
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

  const presetNames = Object.keys(project.presets ?? {});
  const presetPillsHtml = presetNames
    .map(
      (name) =>
        `<button type="button" class="preset-pill" data-preset="${escapeHtml(name)}">${escapeHtml(name)}</button>`,
    )
    .join("\n      ");

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(project.meta.name)} — OpenRig Player</title>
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
      max-width: calc(100vw - 32px);
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      background: rgba(28, 31, 36, 0.88);
      border: 1px solid #2e333d;
      padding: 8px 10px;
      border-radius: 8px;
      font-size: 12px;
      backdrop-filter: blur(8px);
    }
    .hud-group {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }
    body.transparent #hud { display: none; }
    button {
      background: #252931;
      color: #eceff4;
      border: 1px solid #3a404c;
      border-radius: 4px;
      padding: 4px 10px;
      cursor: pointer;
      font-size: 12px;
    }
    button:hover { border-color: #38bdf8; }
    button.preset-pill.active {
      border-color: #38bdf8;
      background: #1e3a5f;
      color: #e0f2fe;
    }
  </style>
</head>
<body>
  <canvas id="stage"></canvas>
  <div id="hud">
    <div id="preset-pills" class="hud-group">
      ${presetPillsHtml}
    </div>
    <div class="hud-group">
      <span id="status">视线跟随已开启</span>
      <button id="toggle" type="button">待机/跟随：开启</button>
      <button id="reset-pose" type="button">重置姿态</button>
    </div>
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
      const assetUrls = ${escapeEmbeddedJson(assetEntries)};
      const initialPresetKeys = ${escapeEmbeddedJson(presetNames)};

      const player = await window.OpenRigPlayer.createEmbeddedPlayer(canvas, {
        project,
        assetUrls,
        transparent,
      });

      const statusEl = document.getElementById("status");
      const toggleBtn = document.getElementById("toggle");
      const resetBtn = document.getElementById("reset-pose");
      const pillsContainer = document.getElementById("preset-pills");
      let tracking = true;
      let activePreset = null;

      const loop = player.startLiveLoop({
        transparent,
        onStatus: (text) => { statusEl.textContent = text; },
      });

      const renderPresetPills = () => {
        const keys = Object.keys(project.presets || {});
        const names = keys.length > 0 ? keys : initialPresetKeys;
        pillsContainer.textContent = "";
        for (const name of names) {
          const pill = document.createElement("button");
          pill.type = "button";
          pill.className = "preset-pill" + (activePreset === name ? " active" : "");
          pill.dataset.preset = name;
          pill.textContent = name;
          pill.addEventListener("click", () => {
            activePreset = name;
            loop.setPose((project.presets && project.presets[name]) || {});
            statusEl.textContent = "姿态：" + name;
            renderPresetPills();
          });
          pillsContainer.appendChild(pill);
        }
      };
      renderPresetPills();

      toggleBtn.addEventListener("click", () => {
        tracking = !tracking;
        loop.setTracking(tracking);
        toggleBtn.textContent = tracking ? "待机/跟随：开启" : "待机/跟随：待机";
      });

      resetBtn.addEventListener("click", () => {
        activePreset = null;
        loop.setPose(null);
        statusEl.textContent = tracking ? "视线跟随已开启" : "已重置姿态";
        renderPresetPills();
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
