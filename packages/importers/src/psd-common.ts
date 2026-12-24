import type { BlendMode, ParameterDef } from "@openrig/spec";

export interface PsdLayerLike {
  name?: string;
  hidden?: boolean;
  opacity?: number;
  blendMode?: string;
  clipping?: boolean;
  left?: number;
  top?: number;
  children?: PsdLayerLike[];
}

export interface ScopedLeafContext<T extends PsdLayerLike> {
  layer: T;
  effectiveHidden: boolean;
  effectiveOpacity: number;
  clipTargetIds: string[];
}

export const STANDARD_IMPORT_PARAM_IDS = [
  "ParamAngleX",
  "ParamAngleY",
  "ParamAngleZ",
  "ParamBreath",
  "ParamEyeLOpen",
  "ParamEyeROpen",
  "ParamEyeBallX",
  "ParamEyeBallY",
  "ParamMouthOpenY",
  "ParamMouthForm",
  "ParamWind",
] as const;

const DEFAULT_IMPORT_PARAMS: readonly ParameterDef[] = [
  { id: "ParamAngleX", name: "转头 X", min: -30, max: 30, default: 0, group: "头部" },
  { id: "ParamAngleY", name: "转头 Y", min: -30, max: 30, default: 0, group: "头部" },
  { id: "ParamAngleZ", name: "歪头 Z", min: -30, max: 30, default: 0, group: "头部" },
  { id: "ParamBreath", name: "呼吸", min: 0, max: 1, default: 0, group: "待机" },
  { id: "ParamEyeLOpen", name: "左眼开合", min: 0, max: 1, default: 1, group: "眼部" },
  { id: "ParamEyeROpen", name: "右眼开合", min: 0, max: 1, default: 1, group: "眼部" },
  { id: "ParamEyeBallX", name: "眼球 X", min: -1, max: 1, default: 0, group: "眼部" },
  { id: "ParamEyeBallY", name: "眼球 Y", min: -1, max: 1, default: 0, group: "眼部" },
  { id: "ParamMouthOpenY", name: "张嘴", min: 0, max: 1, default: 0, group: "口型" },
  { id: "ParamMouthForm", name: "嘴型微笑", min: -1, max: 1, default: 0, group: "口型" },
  { id: "ParamWind", name: "微风强度", min: -1, max: 1, default: 0, group: "物理" },
];

export function createDefaultImportParameters(): ParameterDef[] {
  return DEFAULT_IMPORT_PARAMS.map((p) => ({ ...p }));
}

export function createDefaultImportPresets(): Record<string, Record<string, number>> {
  const defaultPose: Record<string, number> = {};
  for (const p of DEFAULT_IMPORT_PARAMS) {
    defaultPose[p.id] = p.default;
  }
  return {
    default: defaultPose,
    blink: { ParamEyeLOpen: 0, ParamEyeROpen: 0 },
    look_left: { ParamAngleX: -28, ParamAngleY: 4 },
    look_right: { ParamAngleX: 28, ParamAngleY: -4 },
    breath_peak: { ParamBreath: 1 },
    wind_sway: { ParamWind: 1 },
    smile: { ParamMouthForm: 1, ParamMouthOpenY: 0.2 },
  };
}

export function sanitizeLayerId(raw: string, index: number): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return clean ? `${clean}_${index}` : `layer_${index}`;
}

export function mapPsdBlendMode(mode?: string): BlendMode {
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

/**
 * Traverses a PSD layer tree with strict group-scoped clipping isolation.
 * - Each group starts with an empty `localBaseIds` so bases never leak across groups.
 * - A clipped group (`layer.clipping === true`) inherits the immediately preceding base
 *   targets within its enclosing group without overwriting `localBaseIds`.
 * - An unclipped non-empty group sets the enclosing group's `localBaseIds` to its emitted leaves.
 * - An empty/skipped non-clipping leaf or group resets `localBaseIds` to `[]`.
 */
export function walkPsdLayersScoped<T extends PsdLayerLike>(
  layers: T[] | undefined,
  emitLeaf: (ctx: ScopedLeafContext<T>) => string | null,
  parentHidden = false,
  parentOpacity = 1,
  inheritedClipIds: string[] = [],
): string[] {
  if (!layers || layers.length === 0) return [];

  let localBaseIds: string[] = [];
  const emittedIds: string[] = [];

  for (const layer of layers) {
    const effectiveHidden = parentHidden || Boolean(layer.hidden);
    const layerOpacity =
      typeof layer.opacity === "number" ? Math.max(0, Math.min(1, layer.opacity)) : 1;
    const effectiveOpacity = Math.max(0, Math.min(1, parentOpacity * layerOpacity));

    const isGroup = Array.isArray(layer.children) && layer.children.length > 0;
    if (isGroup) {
      if (layer.clipping) {
        const childInherited =
          localBaseIds.length > 0 ? [...localBaseIds] : [...inheritedClipIds];
        const childIds = walkPsdLayersScoped(
          layer.children as T[],
          emitLeaf,
          effectiveHidden,
          effectiveOpacity,
          childInherited,
        );
        emittedIds.push(...childIds);
      } else {
        const childIds = walkPsdLayersScoped(
          layer.children as T[],
          emitLeaf,
          effectiveHidden,
          effectiveOpacity,
          [...inheritedClipIds],
        );
        localBaseIds = [...childIds];
        emittedIds.push(...childIds);
      }
      continue;
    }

    const clipTargetIds = layer.clipping
      ? localBaseIds.length > 0
        ? [...localBaseIds]
        : [...inheritedClipIds]
      : [...inheritedClipIds];

    const nodeId = emitLeaf({
      layer,
      effectiveHidden,
      effectiveOpacity,
      clipTargetIds,
    });

    if (!layer.clipping) {
      localBaseIds = nodeId ? [nodeId] : [];
    }
    if (nodeId) {
      emittedIds.push(nodeId);
    }
  }

  return emittedIds;
}
