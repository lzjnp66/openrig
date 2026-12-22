import { readPsd } from "ag-psd";
import { BlendMode, migrateProject, OpenRigProject, SCHEMA_VERSION, SceneNode } from "@openrig/spec";

export interface ImportedBrowserBundle {
  project: OpenRigProject;
  assetUrls: Record<string, string>;
}

function sanitizeId(raw: string, index: number): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return clean ? `${clean}_${index}` : `layer_${index}`;
}

function mapBlendMode(mode?: string): BlendMode {
  switch (mode) {
    case "multiply":
      return "multiply";
    case "screen":
      return "screen";
    case "linear dodge":
    case "add":
      return "add";
    default:
      return "normal";
  }
}

export async function importPsdInBrowser(file: File): Promise<ImportedBrowserBundle> {
  const buf = await file.arrayBuffer();
  const psd = readPsd(buf, { useImageData: false });
  const assets: OpenRigProject["assets"] = {};
  const assetUrls: Record<string, string> = {};
  const nodes: SceneNode[] = [];

  let index = 1;
  let lastBase: string | null = null;

  const walk = (
    layers: typeof psd.children,
    parentHidden = false,
    parentOpacity = 1,
  ) => {
    if (!layers) return;
    for (const layer of layers) {
      const effectiveHidden = parentHidden || Boolean(layer.hidden);
      const layerOpacity =
        typeof layer.opacity === "number" ? Math.max(0, Math.min(1, layer.opacity)) : 1;
      const effectiveOpacity = Math.max(0, Math.min(1, parentOpacity * layerOpacity));

      if (layer.children && layer.children.length > 0) {
        walk(layer.children, effectiveHidden, effectiveOpacity);
        continue;
      }
      if (!layer.canvas) continue;
      const id = sanitizeId(layer.name ?? "layer", index);
      const dataUrl = layer.canvas.toDataURL("image/png");
      assets[id] = {
        path: `assets/layers/${id}.png`,
        width: layer.canvas.width,
        height: layer.canvas.height,
      };
      assetUrls[id] = dataUrl;
      const clipTo =
        layer.clipping && lastBase ? { targetIds: [lastBase] } : undefined;
      nodes.push({
        id,
        type: "mesh",
        name: layer.name ?? id,
        parentId: null,
        assetId: id,
        semanticRole: "custom",
        position: [layer.left ?? 0, layer.top ?? 0],
        pivot: [0.5, 0.5],
        rotation: 0,
        scale: [1, 1],
        zDepth: 0,
        drawOrder: index * 10,
        opacity: effectiveOpacity,
        visible: !effectiveHidden,
        blendMode: mapBlendMode(layer.blendMode),
        ...(clipTo ? { clipTo } : {}),
        meshSpec: { kind: "grid", cols: 4, rows: 4 },
      });
      if (!layer.clipping) lastBase = id;
      index++;
    }
  };
  walk(psd.children);

  const project: OpenRigProject = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      name: file.name.replace(/\.psd$/i, ""),
      canvas: { width: psd.width, height: psd.height },
    },
    assets,
    parameters: [
      { id: "ParamAngleX", name: "转头 X", min: -30, max: 30, default: 0, group: "头部" },
      { id: "ParamAngleY", name: "转头 Y", min: -30, max: 30, default: 0, group: "头部" },
      { id: "ParamBreath", name: "呼吸", min: 0, max: 1, default: 0, group: "待机" },
      { id: "ParamEyeLOpen", name: "左眼开合", min: 0, max: 1, default: 1, group: "眼部" },
      { id: "ParamEyeROpen", name: "右眼开合", min: 0, max: 1, default: 1, group: "眼部" },
      { id: "ParamWind", name: "微风强度", min: -1, max: 1, default: 0, group: "物理" },
    ],
    nodes,
    keyforms: [],
    modifiers: [],
    physics: [],
    glue: [],
    presets: {
      default: { ParamAngleX: 0, ParamAngleY: 0, ParamBreath: 0, ParamEyeLOpen: 1, ParamEyeROpen: 1, ParamWind: 0 },
      blink: { ParamEyeLOpen: 0, ParamEyeROpen: 0 },
      look_left: { ParamAngleX: -28, ParamAngleY: 4 },
      look_right: { ParamAngleX: 28, ParamAngleY: -4 },
      breath_peak: { ParamBreath: 1 },
      wind_sway: { ParamWind: 1 },
    },
  };

  return { project, assetUrls };
}

function loadBlobImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Failed to decode PNG: ${file.name}`));
    };
    img.src = url;
  });
}

export async function importPngFilesInBrowser(files: File[]): Promise<ImportedBrowserBundle> {
  const pngFiles = [...files]
    .filter((f) => f.name.toLowerCase().endsWith(".png") || f.type === "image/png")
    .sort((a, b) => a.name.localeCompare(b.name));
  if (pngFiles.length === 0) {
    throw new Error("未选择有效的 PNG 文件");
  }

  const assets: OpenRigProject["assets"] = {};
  const assetUrls: Record<string, string> = {};
  const nodes: SceneNode[] = [];
  let maxW = 512;
  let maxH = 640;

  let index = 1;
  for (const file of pngFiles) {
    const img = await loadBlobImage(file);
    const w = Math.max(1, img.naturalWidth || img.width);
    const h = Math.max(1, img.naturalHeight || img.height);
    if (w > maxW) maxW = w;
    if (h > maxH) maxH = h;

    const srcCanvas = document.createElement("canvas");
    srcCanvas.width = w;
    srcCanvas.height = h;
    const srcCtx = srcCanvas.getContext("2d");
    if (!srcCtx) throw new Error("2D canvas unavailable");
    srcCtx.drawImage(img, 0, 0);
    const imgData = srcCtx.getImageData(0, 0, w, h);
    const data = imgData.data;

    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 0) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    const hasOpaque = maxX >= minX && maxY >= minY;
    const trimX = hasOpaque ? minX : 0;
    const trimY = hasOpaque ? minY : 0;
    const trimW = hasOpaque ? maxX - minX + 1 : w;
    const trimH = hasOpaque ? maxY - minY + 1 : h;

    const outCanvas = document.createElement("canvas");
    outCanvas.width = trimW;
    outCanvas.height = trimH;
    const outCtx = outCanvas.getContext("2d");
    if (!outCtx) throw new Error("2D canvas unavailable");
    outCtx.drawImage(srcCanvas, trimX, trimY, trimW, trimH, 0, 0, trimW, trimH);

    const baseName = file.name.replace(/\.png$/i, "");
    const id = sanitizeId(baseName, index);
    assets[id] = {
      path: `assets/layers/${id}.png`,
      width: trimW,
      height: trimH,
      trimBox: [trimX, trimY, trimW, trimH],
    };
    assetUrls[id] = outCanvas.toDataURL("image/png");

    nodes.push({
      id,
      type: "mesh",
      name: baseName || id,
      parentId: null,
      assetId: id,
      semanticRole: "custom",
      position: [trimX, trimY],
      pivot: [0.5, 0.5],
      rotation: 0,
      scale: [1, 1],
      zDepth: 0,
      drawOrder: index * 10,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      meshSpec: { kind: "grid", cols: 4, rows: 4 },
    });
    index++;
  }

  const project: OpenRigProject = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      name: pngFiles.length === 1 ? pngFiles[0].name.replace(/\.png$/i, "") : "PNG 导入工程",
      canvas: { width: maxW, height: maxH },
    },
    assets,
    parameters: [
      { id: "ParamAngleX", name: "转头 X", min: -30, max: 30, default: 0, group: "头部" },
      { id: "ParamAngleY", name: "转头 Y", min: -30, max: 30, default: 0, group: "头部" },
      { id: "ParamBreath", name: "呼吸", min: 0, max: 1, default: 0, group: "待机" },
      { id: "ParamEyeLOpen", name: "左眼开合", min: 0, max: 1, default: 1, group: "眼部" },
      { id: "ParamEyeROpen", name: "右眼开合", min: 0, max: 1, default: 1, group: "眼部" },
      { id: "ParamWind", name: "微风强度", min: -1, max: 1, default: 0, group: "物理" },
    ],
    nodes,
    keyforms: [],
    modifiers: [],
    physics: [],
    glue: [],
    presets: {
      default: { ParamAngleX: 0, ParamAngleY: 0, ParamBreath: 0, ParamEyeLOpen: 1, ParamEyeROpen: 1, ParamWind: 0 },
      blink: { ParamEyeLOpen: 0, ParamEyeROpen: 0 },
      look_left: { ParamAngleX: -28, ParamAngleY: 4 },
      look_right: { ParamAngleX: 28, ParamAngleY: -4 },
      breath_peak: { ParamBreath: 1 },
      wind_sway: { ParamWind: 1 },
    },
  };

  return { project, assetUrls };
}

export async function importProjectJsonInBrowser(file: File): Promise<OpenRigProject> {
  const text = await file.text();
  const raw = JSON.parse(text) as unknown;
  return migrateProject(raw);
}
