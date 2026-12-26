import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { OpenRigProject } from "@openrig/spec";
import { RenderFrameStats } from "./renderer.js";

export interface ContactSheetOptions {
  poses?: string[];
  poseOverrides?: Record<string, Record<string, number>>;
  outputPath: string;
  tileWidth?: number;
  tileHeight?: number;
  cols?: number;
  useAtlas?: boolean;
  mipmaps?: boolean;
}

export interface RenderPoseFrameOptions {
  pose?: string;
  overrides?: Record<string, number>;
  outputPath: string;
  width?: number;
  height?: number;
  warmupFrames?: number;
  clearColor?: [number, number, number, number];
  useAtlas?: boolean;
  mipmaps?: boolean;
}

export const DEFAULT_POSES = [
  "default",
  "blink",
  "look_left",
  "look_right",
  "breath_peak",
  "wind_sway",
];

export const BROWSER_CANDIDATES = [
  // Windows
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  // macOS
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  // Linux
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
  "/snap/bin/chromium",
];

export function findHostBrowserExecutable(
  existsFn: (path: string) => boolean = existsSync,
  env: Record<string, string | undefined> = process.env,
): string {
  const envPath = env.OPENRIG_BROWSER_PATH?.trim();
  if (envPath && existsFn(envPath)) return envPath;
  for (const candidate of BROWSER_CANDIDATES) {
    if (existsFn(candidate)) return candidate;
  }
  throw new Error(
    "No host Chrome/Edge executable found. Set OPENRIG_BROWSER_PATH to a Chromium binary.",
  );
}

export function resolveContactSheetPoses(
  options: Pick<ContactSheetOptions, "poses" | "poseOverrides">,
): string[] {
  if (options.poses && options.poses.length > 0) {
    return options.poses.slice();
  }
  if (options.poseOverrides && Object.keys(options.poseOverrides).length > 0) {
    return Object.keys(options.poseOverrides);
  }
  return DEFAULT_POSES.slice();
}

export function resolvePoseParams(
  project: Pick<OpenRigProject, "presets">,
  poseName: string,
  poseOverrides?: Record<string, Record<string, number>>,
): Record<string, number> {
  return {
    ...(project.presets?.[poseName] ?? {}),
    ...(poseOverrides?.[poseName] ?? {}),
  };
}

function getBrowserBundleSource(): string {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const localBundle = resolve(__dirname, "./browser-bundle.js");
  const distBundle = resolve(__dirname, "../dist/browser-bundle.js");
  const bundlePath = existsSync(localBundle) ? localBundle : distBundle;
  if (!existsSync(bundlePath)) {
    throw new Error(`Missing browser bundle at ${localBundle}. Run build first.`);
  }
  return readFileSync(bundlePath, "utf-8");
}

function loadProjectAndAssets(projectDir: string): {
  project: OpenRigProject;
  assetUrls: Record<string, string>;
} {
  const rigPath = resolve(projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const assetUrls: Record<string, string> = {};
  for (const [assetId, asset] of Object.entries(project.assets)) {
    const abs = resolve(projectDir, asset.path);
    const b64 = readFileSync(abs).toString("base64");
    assetUrls[assetId] = `data:image/png;base64,${b64}`;
  }
  return { project, assetUrls };
}

async function runHeadlessHtmlResult<T extends { dataUrl: string }>(
  html: string,
  viewport: { width: number; height: number },
  outputPath: string,
): Promise<{ outputPath: string; result: T }> {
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
    const page = await browser.newPage({ viewport });
    await page.setContent(html, { waitUntil: "domcontentloaded" });
    const result = await page.evaluate(async () => {
      return await (window as unknown as { __RUN_SNAPSHOT__: () => Promise<T> }).__RUN_SNAPSHOT__();
    });
    const base64 = result.dataUrl.replace(/^data:image\/png;base64,/, "");
    const absOut = resolve(outputPath);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, Buffer.from(base64, "base64"));
    return { outputPath: absOut, result };
  } finally {
    await browser.close();
  }
}

export async function renderPoseFrame(
  projectDir: string,
  options: RenderPoseFrameOptions,
): Promise<{
  outputPath: string;
  width: number;
  height: number;
  pose: string;
  params: Record<string, number>;
  stats: RenderFrameStats;
}> {
  const { project, assetUrls } = loadProjectAndAssets(projectDir);
  const poseLabel = options.pose ?? "custom";
  const params = {
    ...(options.pose ? (project.presets?.[options.pose] ?? {}) : {}),
    ...(options.overrides ?? {}),
  };
  const width = options.width ?? project.meta.canvas.width;
  const height = options.height ?? project.meta.canvas.height;
  const warmupFrames =
    options.warmupFrames ??
    (options.pose && (options.pose.includes("wind") || options.pose.includes("sway")) ? 45 : 0);
  const clearColor = options.clearColor ?? [0.09, 0.1, 0.13, 1];
  const useAtlas = options.useAtlas ?? true;

  const bundleSrc = getBrowserBundleSource();
  const payload = JSON.stringify({
    project,
    assetUrls,
    params,
    warmupFrames,
    clearColor,
    useAtlas,
    mipmaps: options.mipmaps,
  }).replace(/</g, "\\u003c");

  const html = `<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;background:transparent;">
  <canvas id="gl" width="${width}" height="${height}"></canvas>
  <script>${bundleSrc}</script>
  <script>
    window.__RUN_SNAPSHOT__ = async () => {
      const cfg = ${payload};
      const glCanvas = document.getElementById("gl");
      const player = await window.OpenRigPlayer.createEmbeddedPlayer(glCanvas, {
        project: cfg.project,
        assetUrls: cfg.assetUrls,
        useAtlas: cfg.useAtlas,
        preserveDrawingBuffer: true,
        mipmaps: cfg.mipmaps,
      });
      player.renderPose(cfg.params, cfg.warmupFrames, cfg.clearColor);
      const stats = player.renderer.getLastFrameStats();
      player.renderer.dispose();
      return { dataUrl: glCanvas.toDataURL("image/png"), stats };
    };
  </script>
</body>
</html>`;

  const { outputPath: absOut, result } = await runHeadlessHtmlResult<{
    dataUrl: string;
    stats: RenderFrameStats;
  }>(html, { width, height }, options.outputPath);
  return { outputPath: absOut, width, height, pose: poseLabel, params, stats: result.stats };
}

export async function renderContactSheet(
  projectDir: string,
  options: ContactSheetOptions,
): Promise<{ outputPath: string; width: number; height: number; poses: string[] }> {
  const { project, assetUrls } = loadProjectAndAssets(projectDir);

  const poses = resolveContactSheetPoses(options);
  const resolvedPoses: Record<string, Record<string, number>> = {};
  for (const poseName of poses) {
    resolvedPoses[poseName] = resolvePoseParams(project, poseName, options.poseOverrides);
  }

  const tileW = options.tileWidth ?? 320;
  const tileH = options.tileHeight ?? 400;
  const cols = options.cols ?? Math.min(3, Math.max(1, poses.length));
  const rows = Math.ceil(poses.length / cols);
  const headerH = 44;
  const sheetW = cols * tileW;
  const sheetH = rows * (tileH + headerH);

  const bundleSrc = getBrowserBundleSource();
  const useAtlas = options.useAtlas ?? true;
  const payload = JSON.stringify({
    project,
    assetUrls,
    poses,
    resolvedPoses,
    tileW,
    tileH,
    cols,
    rows,
    headerH,
    sheetW,
    sheetH,
    useAtlas,
    mipmaps: options.mipmaps,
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
        useAtlas: cfg.useAtlas,
        preserveDrawingBuffer: true,
        mipmaps: cfg.mipmaps,
      });

      for (let i = 0; i < cfg.poses.length; i++) {
        const poseName = cfg.poses[i];
        const preset = cfg.resolvedPoses[poseName] || {};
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
      return { dataUrl: sheet.toDataURL("image/png") };
    };
  </script>
</body>
</html>`;

  const { outputPath: absOut } = await runHeadlessHtmlResult<{ dataUrl: string }>(
    html,
    { width: sheetW, height: sheetH },
    options.outputPath,
  );
  return { outputPath: absOut, width: sheetW, height: sheetH, poses };
}
