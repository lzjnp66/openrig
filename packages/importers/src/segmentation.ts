import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { PNG } from "pngjs";
import {
  applyOperations,
  BlendMode,
  OpenRigProject,
  SCHEMA_VERSION,
  SceneNode,
  SemanticRole,
} from "@openrig/spec";
import { generateLabeledOverview, OverviewLayerItem } from "./atlas-labeler.js";
import { inferSemanticRole, suggestAutoRigOps } from "./auto-rig.js";
import {
  createDefaultImportParameters,
  createDefaultImportPresets,
  sanitizeLayerId,
} from "./psd-common.js";
import { ImportResult } from "./psd.js";

export interface SegmentationImageInput {
  rgba: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  sourceName?: string;
}

export interface SegmentedLayerOutput {
  name: string;
  semanticRole?: SemanticRole;
  /** Layer RGBA pixels (full-canvas or matching `bounds`). */
  rgba?: Uint8Array | Uint8ClampedArray;
  /** Single-channel alpha mask (length === width * height of source image). */
  mask?: Uint8Array | Uint8ClampedArray;
  /** Bounding box on the source canvas when `rgba` is pre-cropped. */
  bounds?: { x: number; y: number; width: number; height: number };
  drawOrder?: number;
  opacity?: number;
  blendMode?: BlendMode;
  confidence?: number;
}

export interface ImageSegmentationContext {
  targetRoles?: SemanticRole[];
  pluginOptions?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface ImageSegmentationPlugin {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  segment(
    input: SegmentationImageInput,
    context?: ImageSegmentationContext,
  ): Promise<SegmentedLayerOutput[]> | SegmentedLayerOutput[];
}

export interface SingleImageSegmentationOptions {
  plugin: ImageSegmentationPlugin | string;
  trim?: boolean;
  autoRig?: boolean;
  skipEmptyLayers?: boolean;
  projectName?: string;
  targetRoles?: SemanticRole[];
  pluginOptions?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface SingleImageImportResult extends ImportResult {
  pluginId: string;
  skippedLayers: number;
}

const pluginRegistry = new Map<string, ImageSegmentationPlugin>();

export function registerSegmentationPlugin(plugin: ImageSegmentationPlugin): void {
  if (!plugin.id || !plugin.id.trim()) {
    throw new Error("Segmentation plugin id must be a non-empty string");
  }
  pluginRegistry.set(plugin.id, plugin);
}

export function unregisterSegmentationPlugin(id: string): boolean {
  return pluginRegistry.delete(id);
}

export function getSegmentationPlugin(id: string): ImageSegmentationPlugin | undefined {
  return pluginRegistry.get(id);
}

export function listSegmentationPlugins(): ImageSegmentationPlugin[] {
  return Array.from(pluginRegistry.values());
}

export function clearSegmentationPlugins(): void {
  pluginRegistry.clear();
}

export interface TrimmedRgbaResult {
  rgba: Buffer;
  width: number;
  height: number;
  trimBox: [number, number, number, number];
  position: [number, number];
  isEmpty: boolean;
}

export function trimRgbaBuffer(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  offsetX = 0,
  offsetY = 0,
): TrimmedRgbaResult {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3];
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
      rgba: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength),
      width,
      height,
      trimBox: [offsetX, offsetY, width, height],
      position: [offsetX, offsetY],
      isEmpty: true,
    };
  }

  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  if (minX === 0 && minY === 0 && w === width && h === height) {
    return {
      rgba: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength),
      width,
      height,
      trimBox: [offsetX, offsetY, width, height],
      position: [offsetX, offsetY],
      isEmpty: false,
    };
  }

  const out = Buffer.allocUnsafe(w * h * 4);
  for (let y = 0; y < h; y++) {
    const srcStart = ((minY + y) * width + minX) * 4;
    const srcEnd = srcStart + w * 4;
    const dstStart = y * w * 4;
    for (let i = 0; i < srcEnd - srcStart; i++) {
      out[dstStart + i] = rgba[srcStart + i];
    }
  }

  return {
    rgba: out,
    width: w,
    height: h,
    trimBox: [offsetX + minX, offsetY + minY, w, h],
    position: [offsetX + minX, offsetY + minY],
    isEmpty: false,
  };
}

function resolvePlugin(pluginOrId: ImageSegmentationPlugin | string): ImageSegmentationPlugin {
  if (typeof pluginOrId !== "string") return pluginOrId;
  const found = getSegmentationPlugin(pluginOrId);
  if (!found) {
    throw new Error(`Segmentation plugin "${pluginOrId}" is not registered`);
  }
  return found;
}

function loadSegmentationInput(input: string | SegmentationImageInput): {
  imageInput: SegmentationImageInput;
  defaultName: string;
} {
  if (typeof input !== "string") {
    const expected = input.width * input.height * 4;
    if (input.rgba.length !== expected) {
      throw new Error(
        `Invalid RGBA buffer length: expected ${expected} (${input.width}x${input.height}x4), got ${input.rgba.length}`,
      );
    }
    return {
      imageInput: input,
      defaultName: input.sourceName ? basename(input.sourceName, extname(input.sourceName)) : "segmented_rig",
    };
  }

  const absIn = resolve(input);
  const png = PNG.sync.read(readFileSync(absIn));
  return {
    imageInput: {
      rgba: png.data,
      width: png.width,
      height: png.height,
      sourceName: basename(absIn),
    },
    defaultName: basename(absIn, extname(absIn)),
  };
}

function materializeLayerRgba(
  layer: SegmentedLayerOutput,
  source: SegmentationImageInput,
): {
  rgba: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
} {
  if (layer.rgba) {
    const b = layer.bounds ?? { x: 0, y: 0, width: source.width, height: source.height };
    const expected = b.width * b.height * 4;
    if (layer.rgba.length !== expected) {
      throw new Error(
        `Segmented layer "${layer.name}" rgba length mismatch: expected ${expected}, got ${layer.rgba.length}`,
      );
    }
    return {
      rgba: layer.rgba,
      width: b.width,
      height: b.height,
      offsetX: b.x,
      offsetY: b.y,
    };
  }

  if (layer.mask) {
    const pixelCount = source.width * source.height;
    if (layer.mask.length !== pixelCount) {
      throw new Error(
        `Segmented layer "${layer.name}" mask length mismatch: expected ${pixelCount}, got ${layer.mask.length}`,
      );
    }
    const out = new Uint8Array(pixelCount * 4);
    for (let p = 0; p < pixelCount; p++) {
      const i = p * 4;
      const srcA = source.rgba[i + 3];
      const maskA = Math.max(0, Math.min(255, layer.mask[p]));
      out[i] = source.rgba[i];
      out[i + 1] = source.rgba[i + 1];
      out[i + 2] = source.rgba[i + 2];
      out[i + 3] = Math.round((srcA * maskA) / 255);
    }
    return {
      rgba: out,
      width: source.width,
      height: source.height,
      offsetX: 0,
      offsetY: 0,
    };
  }

  throw new Error(`Segmented layer "${layer.name}" must provide either rgba or mask`);
}

function nextUniqueId(used: Set<string>, base: string): string {
  if (!used.has(base)) return base;
  let i = 1;
  while (used.has(`${base}_${i}`)) i++;
  return `${base}_${i}`;
}

function bufferToPng(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): PNG {
  const png = new PNG({ width, height });
  Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength).copy(png.data);
  return png;
}

export async function importSingleImageWithSegmentation(
  input: string | SegmentationImageInput,
  outputDir: string,
  options: SingleImageSegmentationOptions,
): Promise<SingleImageImportResult> {
  const plugin = resolvePlugin(options.plugin);
  const { imageInput, defaultName } = loadSegmentationInput(input);
  const rawLayers = await plugin.segment(imageInput, {
    targetRoles: options.targetRoles,
    pluginOptions: options.pluginOptions,
    signal: options.signal,
  });

  const absOut = resolve(outputDir);
  const layersDir = resolve(absOut, "assets", "layers");
  mkdirSync(layersDir, { recursive: true });

  const shouldTrim = options.trim ?? true;
  const skipEmpty = options.skipEmptyLayers ?? true;
  const usedIds = new Set<string>();
  const assets: OpenRigProject["assets"] = {};
  const nodes: SceneNode[] = [];
  const overviewItems: OverviewLayerItem[] = [];
  let skippedLayers = 0;

  rawLayers.forEach((layer, idx) => {
    const materialized = materializeLayerRgba(layer, imageInput);
    const trimmed = trimRgbaBuffer(
      materialized.rgba,
      materialized.width,
      materialized.height,
      materialized.offsetX,
      materialized.offsetY,
    );

    if (trimmed.isEmpty && skipEmpty) {
      skippedLayers++;
      return;
    }

    const outRgba = shouldTrim ? trimmed.rgba : materialized.rgba;
    const outW = shouldTrim ? trimmed.width : materialized.width;
    const outH = shouldTrim ? trimmed.height : materialized.height;
    const position: [number, number] = shouldTrim
      ? trimmed.position
      : [materialized.offsetX, materialized.offsetY];
    const trimBox: [number, number, number, number] | undefined = shouldTrim
      ? trimmed.trimBox
      : undefined;

    const baseId = sanitizeLayerId(layer.name, nodes.length + 1);
    const id = nextUniqueId(usedIds, baseId);
    usedIds.add(id);

    const relPath = `assets/layers/${id}.png`;
    const png = bufferToPng(outRgba, outW, outH);
    writeFileSync(resolve(absOut, relPath), PNG.sync.write(png));

    assets[id] = {
      path: relPath,
      width: outW,
      height: outH,
      ...(trimBox ? { trimBox } : {}),
    };

    const role = layer.semanticRole ?? inferSemanticRole(layer.name);
    nodes.push({
      id,
      type: "mesh",
      name: layer.name,
      parentId: null,
      assetId: id,
      semanticRole: role,
      position,
      pivot: [0.5, 0.5],
      rotation: 0,
      scale: [1, 1],
      zDepth: 0,
      drawOrder: layer.drawOrder ?? (idx + 1) * 10,
      opacity:
        typeof layer.opacity === "number" ? Math.max(0, Math.min(1, layer.opacity)) : 1,
      visible: true,
      blendMode: layer.blendMode ?? "normal",
      meshSpec: { kind: "grid", cols: 4, rows: 4 },
    });

    overviewItems.push({ index: nodes.length, id, name: layer.name, png });
  });

  if (nodes.length === 0) {
    throw new Error(
      `Segmentation plugin "${plugin.id}" produced zero non-empty layers`,
    );
  }

  let project: OpenRigProject = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      name: options.projectName ?? defaultName,
      canvas: { width: imageInput.width, height: imageInput.height },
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

  if (options.autoRig !== false) {
    const ops = suggestAutoRigOps(project);
    if (ops.length > 0) {
      project = applyOperations(project, ops).project;
    }
  }

  const rigPath = resolve(absOut, "rig.json");
  writeFileSync(rigPath, JSON.stringify(project, null, 2), "utf-8");

  const overviewPath = resolve(absOut, "assets", "labeled_overview.png");
  generateLabeledOverview(overviewItems, overviewPath);

  return {
    projectDir: absOut,
    rigPath,
    overviewPath,
    layerCount: nodes.length,
    project,
    pluginId: plugin.id,
    skippedLayers,
  };
}
