import { readPsd } from "ag-psd";
import { OpenRigProject, SCHEMA_VERSION, SceneNode } from "@openrig/spec";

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

export async function importPsdInBrowser(file: File): Promise<ImportedBrowserBundle> {
  const buf = await file.arrayBuffer();
  const psd = readPsd(buf, { useImageData: false });
  const assets: OpenRigProject["assets"] = {};
  const assetUrls: Record<string, string> = {};
  const nodes: SceneNode[] = [];

  let index = 1;
  let lastBase: string | null = null;

  const walk = (layers: typeof psd.children) => {
    if (!layers) return;
    for (const layer of layers) {
      if (layer.children && layer.children.length > 0) {
        walk(layer.children);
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
        opacity: typeof layer.opacity === "number" ? layer.opacity : 1,
        visible: !layer.hidden,
        blendMode: "normal",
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
