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
  OpenRigProject,
  SCHEMA_VERSION,
  SceneNode,
} from "@openrig/spec";
import { generateLabeledOverview, OverviewLayerItem } from "./atlas-labeler.js";
import { suggestAutoRigOps } from "./auto-rig.js";
import {
  createDefaultImportParameters,
  createDefaultImportPresets,
  mapPsdBlendMode,
  sanitizeLayerId,
  walkPsdLayersScoped,
} from "./psd-common.js";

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

  const assets: OpenRigProject["assets"] = {};
  const nodes: SceneNode[] = [];
  const overviewItems: OverviewLayerItem[] = [];

  let index = 1;

  walkPsdLayersScoped<Layer>(
    psd.children,
    ({ layer, effectiveHidden, effectiveOpacity, clipTargetIds }) => {
      if (!layer.imageData) return null;
      const trimmed = imageDataToTrimmedPng(layer.imageData as unknown as {
        width: number;
        height: number;
        data: Uint8ClampedArray;
      });
      if (!trimmed) return null;

      const id = sanitizeLayerId(layer.name ?? "layer", index);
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
        blendMode: mapPsdBlendMode(layer.blendMode),
        ...(clipTargetIds.length > 0 ? { clipTo: { targetIds: [...clipTargetIds] } } : {}),
        meshSpec: { kind: "grid", cols: 4, rows: 4 },
      });

      overviewItems.push({ index, id, name: layer.name ?? id, png: trimmed.png });
      index++;
      return id;
    },
  );

  let project: OpenRigProject = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      name: basename(psdPath, extname(psdPath)),
      canvas: { width: canvasW, height: canvasH },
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
