import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { OpenRigProject } from "@openrig/spec";

export interface ExportStandalonePlayerOptions {
  singleFile?: boolean;
  useAtlas?: boolean;
}

export function escapeEmbeddedJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function escapeInlineScript(js: string): string {
  return js.replace(/<\/(script)/gi, "<\\/$1");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function mimeForAsset(assetPath: string): string {
  switch (extname(assetPath).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".svg":
      return "image/svg+xml";
    case ".gif":
      return "image/gif";
    default:
      return "application/octet-stream";
  }
}

function isWithinProject(rootDir: string, targetPath: string): boolean {
  const rel = relative(resolve(rootDir), resolve(targetPath));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export function exportStandalonePlayer(
  projectDir: string,
  outputDir: string,
  options?: ExportStandalonePlayerOptions,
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
  const bundleSrc = readFileSync(bundlePath, "utf-8");

  const singleFile = Boolean(options?.singleFile);
  const defaultUseAtlas = options?.useAtlas ?? true;
  const absOut = resolve(outputDir);
  let finalOutDir: string;
  let htmlFileName: string;
  let htmlPath: string;
  const assetEntries: Record<string, string> = {};

  if (singleFile) {
    if (extname(absOut).toLowerCase() === ".html") {
      finalOutDir = dirname(absOut);
      htmlFileName = basename(absOut);
      htmlPath = absOut;
    } else {
      finalOutDir = absOut;
      htmlFileName = "index.html";
      htmlPath = resolve(absOut, "index.html");
    }
    mkdirSync(finalOutDir, { recursive: true });

    for (const [id, def] of Object.entries(project.assets)) {
      const absAsset = resolve(projectDir, def.path);
      if (!isWithinProject(projectDir, absAsset)) {
        throw new Error(`Asset "${id}" path escapes project directory: ${def.path}`);
      }
      if (!existsSync(absAsset)) {
        throw new Error(`Missing asset "${id}" at ${absAsset}`);
      }
      const b64 = readFileSync(absAsset).toString("base64");
      assetEntries[id] = `data:${mimeForAsset(def.path)};base64,${b64}`;
    }
  } else {
    finalOutDir = absOut;
    htmlFileName = "index.html";
    htmlPath = resolve(absOut, "index.html");
    mkdirSync(absOut, { recursive: true });
    cpSync(rigPath, resolve(absOut, "rig.json"));

    const srcAssets = resolve(projectDir, "assets");
    if (existsSync(srcAssets)) {
      cpSync(srcAssets, resolve(absOut, "assets"), { recursive: true });
    }

    writeFileSync(resolve(absOut, "player.js"), bundleSrc, "utf-8");

    for (const [id, def] of Object.entries(project.assets)) {
      assetEntries[id] = `./${def.path}`;
    }
  }

  const presetLabels: Record<string, string> = {
    default: "默认",
    blink: "闭眼",
    smile: "微笑",
    talk: "张嘴说话",
    look_left: "左看",
    look_right: "右看",
    look_up: "上看",
    look_down: "下看",
    breath_peak: "呼吸峰值",
    wind_sway: "微风吹拂",
    happy: "开心",
    wave: "挥手",
    shy: "害羞脸红",
    blush: "脸红",
  };
  const presetNames = Object.keys(project.presets ?? {});
  const presetPillsHtml = presetNames
    .map(
      (name) =>
        `<button type="button" class="preset-pill" data-preset="${escapeHtml(name)}">${escapeHtml(presetLabels[name] ?? name)}</button>`,
    )
    .join("\n      ");

  const playerScriptTag = singleFile
    ? `<script>${escapeInlineScript(bundleSrc)}</script>`
    : `<script src="./player.js"></script>`;

  const projectLoaderJs = singleFile
    ? `const project = ${escapeEmbeddedJson(project)};`
    : `const rigResp = await fetch("./rig.json");\n      const project = await rigResp.json();`;

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(project.meta.name)} — OpenRig 播放器</title>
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
    button.preset-pill.active,
    button.driver-toggle.active {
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
      <button id="toggle-webcam" class="driver-toggle" type="button">摄像头面捕：关</button>
      <button id="toggle-mic" class="driver-toggle" type="button">麦克风口型：关</button>
      <button id="reset-pose" type="button">重置姿态</button>
    </div>
  </div>
  ${playerScriptTag}
  <script>
    (async () => {
      const params = new URLSearchParams(location.search);
      const transparent = params.get("transparent") === "1";
      const atlasParam = params.get("atlas");
      const useAtlas = atlasParam === "0" ? false : atlasParam === "1" ? true : ${defaultUseAtlas ? "true" : "false"};
      if (transparent) document.body.classList.add("transparent");

      const canvas = document.getElementById("stage");
      const resize = () => {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
        canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
      };
      resize();
      window.addEventListener("resize", resize);

      ${projectLoaderJs}
      const assetUrls = ${escapeEmbeddedJson(assetEntries)};
      const initialPresetKeys = ${escapeEmbeddedJson(presetNames)};

      const player = await window.OpenRigPlayer.createEmbeddedPlayer(canvas, {
        project,
        assetUrls,
        transparent,
        useAtlas,
      });

      const statusEl = document.getElementById("status");
      const toggleBtn = document.getElementById("toggle");
      const webcamBtn = document.getElementById("toggle-webcam");
      const micBtn = document.getElementById("toggle-mic");
      const resetBtn = document.getElementById("reset-pose");
      const pillsContainer = document.getElementById("preset-pills");
      let tracking = true;
      let webcamOn = false;
      let micOn = false;
      let activePreset = null;

      const loop = player.startLiveLoop({
        transparent,
        onStatus: (text) => { statusEl.textContent = text; },
      });

      const PRESET_LABELS = ${escapeEmbeddedJson(presetLabels)};
      const renderPresetPills = () => {
        const keys = Object.keys(project.presets || {});
        const names = keys.length > 0 ? keys : initialPresetKeys;
        pillsContainer.textContent = "";
        for (const name of names) {
          const label = PRESET_LABELS[name] || name;
          const pill = document.createElement("button");
          pill.type = "button";
          pill.className = "preset-pill" + (activePreset === name ? " active" : "");
          pill.dataset.preset = name;
          pill.textContent = label;
          pill.addEventListener("click", () => {
            activePreset = name;
            loop.setPose((project.presets && project.presets[name]) || {});
            statusEl.textContent = "姿态：" + label;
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

      webcamBtn.addEventListener("click", async () => {
        const next = !webcamOn;
        webcamBtn.disabled = true;
        const ok = await loop.setWebcamTracking(next);
        if (ok) {
          webcamOn = next;
          webcamBtn.textContent = webcamOn ? "摄像头面捕：开" : "摄像头面捕：关";
          webcamBtn.classList.toggle("active", webcamOn);
        } else {
          webcamOn = false;
          webcamBtn.textContent = "摄像头面捕：关";
          webcamBtn.classList.remove("active");
        }
        webcamBtn.disabled = false;
      });

      micBtn.addEventListener("click", async () => {
        const next = !micOn;
        micBtn.disabled = true;
        const ok = await loop.setMicLipSync(next);
        if (ok) {
          micOn = next;
          micBtn.textContent = micOn ? "麦克风口型：开" : "麦克风口型：关";
          micBtn.classList.toggle("active", micOn);
        } else {
          micOn = false;
          micBtn.textContent = "麦克风口型：关";
          micBtn.classList.remove("active");
        }
        micBtn.disabled = false;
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
  writeFileSync(htmlPath, html, "utf-8");

  if (singleFile) {
    return {
      outputDir: finalOutDir,
      files: [htmlFileName],
    };
  }

  return {
    outputDir: finalOutDir,
    files: ["index.html", "player.js", "rig.json", "assets/"],
  };
}
