import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { OpenRigProject } from "@openrig/spec";

export interface ContactSheetOptions {
  poses?: string[];
  outputPath: string;
  tileWidth?: number;
  tileHeight?: number;
  cols?: number;
}

const DEFAULT_POSES = [
  "default",
  "blink",
  "look_left",
  "look_right",
  "breath_peak",
  "wind_sway",
];

const BROWSER_CANDIDATES = [
  process.env.OPENRIG_BROWSER_PATH ?? "",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);

export function findHostBrowserExecutable(): string {
  for (const candidate of BROWSER_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    "No host Chrome/Edge executable found. Set OPENRIG_BROWSER_PATH to a Chromium binary.",
  );
}

function getBrowserBundleSource(): string {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const bundlePath = resolve(__dirname, "./browser-bundle.js");
  if (!existsSync(bundlePath)) {
    throw new Error(`Missing browser bundle at ${bundlePath}. Run build first.`);
  }
  return readFileSync(bundlePath, "utf-8");
}

export async function renderContactSheet(
  projectDir: string,
  options: ContactSheetOptions,
): Promise<{ outputPath: string; width: number; height: number; poses: string[] }> {
  const rigPath = resolve(projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;

  const poses = (options.poses && options.poses.length > 0 ? options.poses : DEFAULT_POSES).slice();
  const tileW = options.tileWidth ?? 320;
  const tileH = options.tileHeight ?? 400;
  const cols = options.cols ?? Math.min(3, poses.length);
  const rows = Math.ceil(poses.length / cols);
  const headerH = 44;
  const sheetW = cols * tileW;
  const sheetH = rows * (tileH + headerH);

  const assetUrls: Record<string, string> = {};
  for (const [assetId, asset] of Object.entries(project.assets)) {
    const abs = resolve(projectDir, asset.path);
    const b64 = readFileSync(abs).toString("base64");
    assetUrls[assetId] = `data:image/png;base64,${b64}`;
  }

  const bundleSrc = getBrowserBundleSource();
  const payload = JSON.stringify({
    project,
    assetUrls,
    poses,
    tileW,
    tileH,
    cols,
    rows,
    headerH,
    sheetW,
    sheetH,
  }).replace(/</g, "\\u003c");

  const html = `<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;background:#141619;">
  <canvas id="gl" width="${tileW}" height="${tileH}"></canvas>
  <canvas id="sheet" width="${sheetW}" height="${sheetH}"></canvas>
  <script>${bundleSrc}</script>
  <script>
    window.__RUN_SNAPSHOT__ = async () => {
      const cfg = ${payload};
      const glCanvas = document.getElementById("gl");
      const sheet = document.getElementById("sheet");
      const ctx = sheet.getContext("2d");
      ctx.fillStyle = "#141619";
      ctx.fillRect(0, 0, cfg.sheetW, cfg.sheetH);

      const player = await window.OpenRigPlayer.createEmbeddedPlayer(glCanvas, {
        project: cfg.project,
        assetUrls: cfg.assetUrls,
      });

      for (let i = 0; i < cfg.poses.length; i++) {
        const poseName = cfg.poses[i];
        const preset = cfg.project.presets[poseName] || {};
        const warmup = poseName.includes("wind") || poseName.includes("sway") ? 45 : 0;
        const frame = player.renderPose(preset, warmup, [0.09, 0.1, 0.13, 1]);

        const col = i % cfg.cols;
        const row = Math.floor(i / cfg.cols);
        const x = col * cfg.tileW;
        const y = row * (cfg.tileH + cfg.headerH);

        // Tile background & border
        ctx.fillStyle = "#1c1f24";
        ctx.fillRect(x, y, cfg.tileW, cfg.headerH);
        ctx.drawImage(glCanvas, x, y + cfg.headerH);
        ctx.strokeStyle = "#2e333d";
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, cfg.tileW - 1, cfg.tileH + cfg.headerH - 1);

        ctx.fillStyle = "#eceff4";
        ctx.font = "600 14px sans-serif";
        ctx.fillText(poseName, x + 12, y + 19);

        const ax = (frame.params.ParamAngleX ?? 0).toFixed(0);
        const ay = (frame.params.ParamAngleY ?? 0).toFixed(0);
        const eye = (frame.params.ParamEyeLOpen ?? 1).toFixed(2);
        const br = (frame.params.ParamBreath ?? 0).toFixed(2);
        ctx.fillStyle = "#8f98a8";
        ctx.font = "11px monospace";
        ctx.fillText("X:" + ax + " Y:" + ay + " Eye:" + eye + " Br:" + br, x + 12, y + 36);
      }

      player.renderer.dispose();
      return sheet.toDataURL("image/png");
    };
  </script>
</body>
</html>`;

  const executablePath = findHostBrowserExecutable();
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-webgl",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
    ],
  });

  try {
    const page = await browser.newPage({ viewport: { width: sheetW, height: sheetH } });
    await page.setContent(html, { waitUntil: "domcontentloaded" });
    const dataUrl = await page.evaluate(async () => {
      return await (window as unknown as { __RUN_SNAPSHOT__: () => Promise<string> }).__RUN_SNAPSHOT__();
    });
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
    const absOut = resolve(options.outputPath);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, Buffer.from(base64, "base64"));
    return { outputPath: absOut, width: sheetW, height: sheetH, poses };
  } finally {
    await browser.close();
  }
}
