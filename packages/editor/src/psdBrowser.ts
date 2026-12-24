import { readPsd } from "ag-psd";
import {
  createDefaultImportParameters,
  createDefaultImportPresets,
  mapPsdBlendMode,
  PsdLayerLike,
  sanitizeLayerId,
  walkPsdLayersScoped,
} from "@openrig/importers/psd-common";
import { migrateProject, OpenRigProject, SCHEMA_VERSION, SceneNode } from "@openrig/spec";

export interface ImportedBrowserBundle {
  project: OpenRigProject;
  assetUrls: Record<string, string>;
}

export interface BrowserPsdLayerLike extends PsdLayerLike {
  canvas?: {
    width: number;
    height: number;
    toDataURL(type?: string): string;
  };
  children?: BrowserPsdLayerLike[];
}

export function buildBrowserPsdBundle(
  psd: {
    width: number;
    height: number;
    children?: BrowserPsdLayerLike[];
  },
  projectName: string,
): ImportedBrowserBundle {
  const assets: OpenRigProject["assets"] = {};
  const assetUrls: Record<string, string> = {};
  const nodes: SceneNode[] = [];

  let index = 1;

  walkPsdLayersScoped<BrowserPsdLayerLike>(
    psd.children,
    ({ layer, effectiveHidden, effectiveOpacity, clipTargetIds }) => {
      if (!layer.canvas) return null;
      const id = sanitizeLayerId(layer.name ?? "layer", index);
      const dataUrl = layer.canvas.toDataURL("image/png");
      assets[id] = {
        path: `assets/layers/${id}.png`,
        width: layer.canvas.width,
        height: layer.canvas.height,
      };
      assetUrls[id] = dataUrl;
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
        blendMode: mapPsdBlendMode(layer.blendMode),
        ...(clipTargetIds.length > 0 ? { clipTo: { targetIds: [...clipTargetIds] } } : {}),
        meshSpec: { kind: "grid", cols: 4, rows: 4 },
      });
      index++;
      return id;
    },
  );

  const project: OpenRigProject = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      name: projectName,
      canvas: { width: psd.width, height: psd.height },
    },
    assets,
    parameters: createDefaultImportParameters(),
    nodes,
    keyforms: [],
    modifiers: [],
    physics: [],
    glue: [],
    presets: createDefaultImportPresets(),
  };

  return { project, assetUrls };
}

export async function importPsdInBrowser(file: File): Promise<ImportedBrowserBundle> {
  const buf = await file.arrayBuffer();
  const psd = readPsd(buf, { useImageData: false });
  return buildBrowserPsdBundle(
    psd as { width: number; height: number; children?: BrowserPsdLayerLike[] },
    file.name.replace(/\.psd$/i, ""),
  );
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
    const id = sanitizeLayerId(baseName, index);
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
    parameters: createDefaultImportParameters(),
    nodes,
    keyforms: [],
    modifiers: [],
    physics: [],
    glue: [],
    presets: createDefaultImportPresets(),
  };

  return { project, assetUrls };
}

export async function importProjectJsonInBrowser(file: File): Promise<OpenRigProject> {
  const text = await file.text();
  const raw = JSON.parse(text) as unknown;
  return migrateProject(raw);
}
