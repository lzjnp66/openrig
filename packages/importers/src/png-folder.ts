import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { PNG } from "pngjs";
import { OpenRigProject, SCHEMA_VERSION, SceneNode } from "@openrig/spec";
import { generateLabeledOverview, OverviewLayerItem } from "./atlas-labeler.js";
import { ImportResult } from "./psd.js";

function sanitizeId(raw: string, index: number): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return clean ? `${clean}_${index}` : `layer_${index}`;
}

export function importPngFolderToProject(
  inputDir: string,
  outputDir: string,
): ImportResult {
  const absIn = resolve(inputDir);
  const absOut = resolve(outputDir);
  const layersDir = resolve(absOut, "assets", "layers");
  mkdirSync(layersDir, { recursive: true });

  const pngFiles = readdirSync(absIn)
    .filter((f) => f.toLowerCase().endsWith(".png"))
    .sort((a, b) => a.localeCompare(b));

  let maxW = 512;
  let maxH = 512;
  const assets: OpenRigProject["assets"] = {};
  const nodes: SceneNode[] = [];
  const overviewItems: OverviewLayerItem[] = [];

  pngFiles.forEach((file, idx) => {
    const png = PNG.sync.read(readFileSync(resolve(absIn, file)));
    if (png.width > maxW) maxW = png.width;
    if (png.height > maxH) maxH = png.height;

    const rawName = basename(file, extname(file));
    const id = sanitizeId(rawName, idx + 1);
    const relPath = `assets/layers/${id}.png`;
    writeFileSync(resolve(absOut, relPath), PNG.sync.write(png));

    assets[id] = { path: relPath, width: png.width, height: png.height };
    nodes.push({
      id,
      type: "mesh",
      name: rawName,
      parentId: null,
      assetId: id,
      semanticRole: "custom",
      position: [0, 0],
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
    overviewItems.push({ index: idx + 1, id, name: rawName, png });
  });

  const project: OpenRigProject = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      name: basename(absIn),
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
    presets: {
      default: { ParamAngleX: 0, ParamAngleY: 0, ParamBreath: 0, ParamEyeLOpen: 1, ParamEyeROpen: 1, ParamWind: 0 },
      blink: { ParamEyeLOpen: 0, ParamEyeROpen: 0 },
      look_left: { ParamAngleX: -28, ParamAngleY: 4 },
      look_right: { ParamAngleX: 28, ParamAngleY: -4 },
      breath_peak: { ParamBreath: 1 },
      wind_sway: { ParamWind: 1 },
    },
  };

  const rigPath = resolve(absOut, "rig.json");
  writeFileSync(rigPath, JSON.stringify(project, null, 2), "utf-8");

  const overviewPath = resolve(absOut, "assets", "labeled_overview.png");
  generateLabeledOverview(overviewItems, overviewPath);

  return { projectDir: absOut, rigPath, overviewPath, layerCount: nodes.length, project };
}
