import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { PNG } from "pngjs";
import { applyOperations, OpenRigProject, SCHEMA_VERSION, SceneNode } from "@openrig/spec";
import { generateLabeledOverview, OverviewLayerItem } from "./atlas-labeler.js";
import { suggestAutoRigOps } from "./auto-rig.js";
import {
  createDefaultImportParameters,
  createDefaultImportPresets,
  sanitizeLayerId,
} from "./psd-common.js";
import { ImportResult } from "./psd.js";

export interface PngFolderImportOptions {
  trim?: boolean;
  autoRig?: boolean;
}

function trimPng(
  png: PNG,
): { png: PNG; trimBox: [number, number, number, number]; position: [number, number] } {
  let minX = png.width;
  let minY = png.height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const a = png.data[(y * png.width + x) * 4 + 3];
      if (a > 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return {
      png,
      trimBox: [0, 0, png.width, png.height],
      position: [0, 0],
    };
  }

  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  if (minX === 0 && minY === 0 && w === png.width && h === png.height) {
    return {
      png,
      trimBox: [0, 0, png.width, png.height],
      position: [0, 0],
    };
  }

  const trimmed = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    const srcStart = ((minY + y) * png.width + minX) * 4;
    const dstStart = y * w * 4;
    png.data.copy(trimmed.data, dstStart, srcStart, srcStart + w * 4);
  }
  return {
    png: trimmed,
    trimBox: [minX, minY, w, h],
    position: [minX, minY],
  };
}

export function importPngFolderToProject(
  inputDir: string,
  outputDir: string,
  options?: PngFolderImportOptions,
): ImportResult {
  const absIn = resolve(inputDir);
  const absOut = resolve(outputDir);
  const layersDir = resolve(absOut, "assets", "layers");
  mkdirSync(layersDir, { recursive: true });

  const shouldTrim = options?.trim ?? true;
  const pngFiles = readdirSync(absIn)
    .filter((f) => f.toLowerCase().endsWith(".png"))
    .sort((a, b) => a.localeCompare(b));

  let maxW = 512;
  let maxH = 512;
  const assets: OpenRigProject["assets"] = {};
  const nodes: SceneNode[] = [];
  const overviewItems: OverviewLayerItem[] = [];

  pngFiles.forEach((file, idx) => {
    const rawPng = PNG.sync.read(readFileSync(resolve(absIn, file)));
    if (rawPng.width > maxW) maxW = rawPng.width;
    if (rawPng.height > maxH) maxH = rawPng.height;

    const rawName = basename(file, extname(file));
    const id = sanitizeLayerId(rawName, idx + 1);
    const relPath = `assets/layers/${id}.png`;

    let outPng: PNG = rawPng;
    let position: [number, number] = [0, 0];
    let trimBox: [number, number, number, number] | undefined;

    if (shouldTrim) {
      const trimmed = trimPng(rawPng);
      outPng = trimmed.png;
      position = trimmed.position;
      trimBox = trimmed.trimBox;
    }

    writeFileSync(resolve(absOut, relPath), PNG.sync.write(outPng));

    assets[id] = {
      path: relPath,
      width: outPng.width,
      height: outPng.height,
      ...(trimBox ? { trimBox } : {}),
    };
    nodes.push({
      id,
      type: "mesh",
      name: rawName,
      parentId: null,
      assetId: id,
      semanticRole: "custom",
      position,
      pivot: [0.5, 0.5],
      rotation: 0,
      scale: [1, 1],
      zDepth: 0,
      drawOrder: (idx + 1) * 10,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      meshSpec: { kind: "grid", cols: 4, rows: 4 },
    });
    overviewItems.push({ index: idx + 1, id, name: rawName, png: outPng });
  });

  let project: OpenRigProject = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      name: basename(absIn),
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
