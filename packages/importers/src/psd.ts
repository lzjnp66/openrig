import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { initializeCanvas, readPsd, Layer } from "ag-psd";
import { PNG } from "pngjs";

// Pure-JS ImageData factory so ag-psd works in Node without native node-canvas.
initializeCanvas(
  () => {
    throw new Error("2D canvas is unused in Node PSD importer (useImageData: true)");
  },
  undefined,
  (width: number, height: number) =>
    ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
    }) as unknown as ImageData,
);
import {
  applyOperations,
  BlendMode,
  OpenRigProject,
  SCHEMA_VERSION,
  SceneNode,
} from "@openrig/spec";
import { generateLabeledOverview, OverviewLayerItem } from "./atlas-labeler.js";
import { suggestAutoRigOps } from "./auto-rig.js";

export interface PsdImportOptions {
  autoRig?: boolean;
}

export interface ImportResult {
  projectDir: string;
  rigPath: string;
  overviewPath: string;
  layerCount: number;
  project: OpenRigProject;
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

function imageDataToTrimmedPng(
  img: { width: number; height: number; data: Uint8ClampedArray },
): { png: PNG; offX: number; offY: number; width: number; height: number } | null {
  let minX = img.width;
  let minY = img.height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const a = img.data[(y * img.width + x) * 4 + 3];
      if (a > 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;

  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = ((minY + y) * img.width + (minX + x)) * 4;
      const di = (y * w + x) * 4;
      png.data[di] = img.data[si];
      png.data[di + 1] = img.data[si + 1];
      png.data[di + 2] = img.data[si + 2];
      png.data[di + 3] = img.data[si + 3];
    }
  }
  return { png, offX: minX, offY: minY, width: w, height: h };
}

interface CollectedLeafLayer {
  layer: Layer;
  effectiveHidden: boolean;
  effectiveOpacity: number;
}

function collectLeafLayers(
  layers: Layer[] | undefined,
  out: CollectedLeafLayer[] = [],
  parentHidden = false,
  parentOpacity = 1,
): CollectedLeafLayer[] {
  if (!layers) return out;
  for (const layer of layers) {
    const effectiveHidden = parentHidden || Boolean(layer.hidden);
    const layerOpacity =
      typeof layer.opacity === "number" ? Math.max(0, Math.min(1, layer.opacity)) : 1;
    const effectiveOpacity = Math.max(0, Math.min(1, parentOpacity * layerOpacity));

    if (layer.children && layer.children.length > 0) {
      collectLeafLayers(layer.children, out, effectiveHidden, effectiveOpacity);
    } else if (layer.imageData) {
      out.push({ layer, effectiveHidden, effectiveOpacity });
    }
  }
  return out;
}

export function importPsdToProject(
  psdPath: string,
  outputDir: string,
  options?: PsdImportOptions,
): ImportResult {
  const buf = readFileSync(resolve(psdPath));
  const psd = readPsd(buf, { useImageData: true, skipCompositeImageData: true });
  const canvasW = psd.width;
  const canvasH = psd.height;

  const absOut = resolve(outputDir);
  const layersDir = resolve(absOut, "assets", "layers");
  mkdirSync(layersDir, { recursive: true });

  const leafLayers = collectLeafLayers(psd.children);
  const assets: OpenRigProject["assets"] = {};
  const nodes: SceneNode[] = [];
  const overviewItems: OverviewLayerItem[] = [];

  let lastBaseNodeId: string | null = null;
  let index = 1;

  for (const { layer, effectiveHidden, effectiveOpacity } of leafLayers) {
    if (!layer.imageData) continue;
    const trimmed = imageDataToTrimmedPng(layer.imageData as unknown as {
      width: number;
      height: number;
      data: Uint8ClampedArray;
    });
    if (!trimmed) continue;

    const id = sanitizeId(layer.name ?? `layer`, index);
    const relPath = `assets/layers/${id}.png`;
    writeFileSync(resolve(absOut, relPath), PNG.sync.write(trimmed.png));

    const posX = (layer.left ?? 0) + trimmed.offX;
    const posY = (layer.top ?? 0) + trimmed.offY;

    assets[id] = {
      path: relPath,
      width: trimmed.width,
      height: trimmed.height,
      trimBox: [posX, posY, trimmed.width, trimmed.height],
    };

    const isClipping = Boolean(layer.clipping && lastBaseNodeId);
    nodes.push({
      id,
      type: "mesh",
      name: layer.name ?? id,
      parentId: null,
      assetId: id,
      semanticRole: "custom",
      position: [posX, posY],
      pivot: [0.5, 0.5],
      rotation: 0,
      scale: [1, 1],
      zDepth: 0,
      drawOrder: index * 10,
      opacity: effectiveOpacity,
      visible: !effectiveHidden,
      blendMode: mapBlendMode(layer.blendMode),
      ...(isClipping && lastBaseNodeId ? { clipTo: { targetIds: [lastBaseNodeId] } } : {}),
      meshSpec: { kind: "grid", cols: 4, rows: 4 },
    });

    if (!layer.clipping) {
      lastBaseNodeId = id;
    }

    overviewItems.push({ index, id, name: layer.name ?? id, png: trimmed.png });
    index++;
  }

  let project: OpenRigProject = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      name: basename(psdPath, extname(psdPath)),
      canvas: { width: canvasW, height: canvasH },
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

  if (options?.autoRig) {
    const ops = suggestAutoRigOps(project);
    if (ops.length > 0) {
      project = applyOperations(project, ops).project;
    }
  }

  const rigPath = resolve(absOut, "rig.json");
  writeFileSync(rigPath, JSON.stringify(project, null, 2), "utf-8");

  const overviewPath = resolve(absOut, "assets", "labeled_overview.png");
  generateLabeledOverview(overviewItems, overviewPath);

  return { projectDir: absOut, rigPath, overviewPath, layerCount: nodes.length, project };
}
