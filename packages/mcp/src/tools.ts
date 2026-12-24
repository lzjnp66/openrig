import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { buildCornerSynthesisOps, getMeshVertexCount, RigRuntime } from "@openrig/core";
import { createDemoProject } from "@openrig/core/demo";
import {
  importPngFolderToProject,
  importPsdToProject,
  suggestAutoRigOps,
} from "@openrig/importers";
import { bakeModifier, getBuiltinModifierPlugins } from "@openrig/modifiers";
import {
  AtlasRectInput,
  exportStandalonePlayer,
  packTextureAtlas,
  planRenderBatches,
  RenderBatchItem,
  renderContactSheet,
  renderPoseFrame,
} from "@openrig/renderer-webgl";
import {
  Color4,
  DEFAULT_MULTIPLY_COLOR,
  DEFAULT_SCREEN_COLOR,
  KeyformBinding,
  KeyformCurve,
  KeyformProperty,
  KeyformValue,
  OpenRigProject,
  SceneOp,
  Vec2,
  applyOperations,
  validateProject,
} from "@openrig/spec";

function round2(v: number): number {
  const n = Math.round(v * 100) / 100;
  return Object.is(n, -0) ? 0 : n;
}

function isNonDefaultColor4(c: Color4 | undefined, def: Color4): boolean {
  if (!c) return false;
  return c.some((v, i) => Math.abs(v - def[i]) > 1e-6);
}

function colorEqual4(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
): boolean {
  return (
    Math.abs(a[0] - b[0]) <= 1e-6 &&
    Math.abs(a[1] - b[1]) <= 1e-6 &&
    Math.abs(a[2] - b[2]) <= 1e-6 &&
    Math.abs(a[3] - b[3]) <= 1e-6
  );
}

function coordsMatch(
  a: Record<string, number>,
  b: Record<string, number>,
  eps = 1e-4,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!(k in b)) return false;
    if (Math.abs(a[k] - b[k]) > eps) return false;
  }
  return true;
}

function nextUniqueId(existing: Set<string>, prefix: string): string {
  if (!existing.has(prefix)) return prefix;
  let i = 1;
  while (existing.has(`${prefix}_${i}`)) i++;
  return `${prefix}_${i}`;
}

export function toolProjectCreateDemo(args: { outputDir: string; rigged?: boolean }) {
  const absOut = resolve(args.outputDir);
  const bundle = createDemoProject({ rigged: args.rigged ?? true });
  for (const [rel, buf] of Object.entries(bundle.files)) {
    const dst = resolve(absOut, rel);
    mkdirSync(dirname(dst), { recursive: true });
    writeFileSync(dst, buf);
  }
  const rigPath = resolve(absOut, "rig.json");
  writeFileSync(rigPath, JSON.stringify(bundle.project, null, 2), "utf-8");
  return {
    projectDir: absOut,
    rigPath,
    layerCount: bundle.project.nodes.length,
    rigged: args.rigged ?? true,
  };
}

export function toolProjectImport(args: { inputPath: string; outputDir: string }) {
  const absIn = resolve(args.inputPath);
  const st = statSync(absIn);
  const res = st.isDirectory()
    ? importPngFolderToProject(absIn, args.outputDir)
    : extname(absIn).toLowerCase() === ".psd"
      ? importPsdToProject(absIn, args.outputDir)
      : (() => {
          throw new Error(`Unsupported input: ${args.inputPath}`);
        })();
  return {
    projectDir: res.projectDir,
    rigPath: res.rigPath,
    overviewPath: res.overviewPath,
    layerCount: res.layerCount,
  };
}

export function toolSceneInspect(args: { projectDir: string }) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const validation = validateProject(project);
  const keyformProperties: Record<string, number> = {};
  let curvedKeyformCount = 0;
  for (const kf of project.keyforms) {
    keyformProperties[kf.property] = (keyformProperties[kf.property] ?? 0) + 1;
    if (kf.curve && kf.curve !== "linear") curvedKeyformCount++;
  }
  const tintedNodeIds: string[] = [];
  let meshCount = 0;
  let deformerCount = 0;
  for (const n of project.nodes) {
    if (n.type === "mesh") {
      meshCount++;
      if (
        isNonDefaultColor4(n.multiplyColor, DEFAULT_MULTIPLY_COLOR) ||
        isNonDefaultColor4(n.screenColor, DEFAULT_SCREEN_COLOR)
      ) {
        tintedNodeIds.push(n.id);
      }
    } else {
      deformerCount++;
    }
  }
  return {
    schemaVersion: project.schemaVersion,
    meta: project.meta,
    assets: project.assets,
    parameters: project.parameters,
    nodes: project.nodes.map((n) => {
      if (n.type === "mesh") {
        return {
          id: n.id,
          type: n.type,
          name: n.name,
          parentId: n.parentId,
          assetId: n.assetId,
          semanticRole: n.semanticRole,
          position: n.position,
          rotation: n.rotation,
          scale: n.scale,
          zDepth: n.zDepth,
          drawOrder: n.drawOrder,
          pivot: n.pivot,
          opacity: n.opacity,
          visible: n.visible,
          blendMode: n.blendMode,
          multiplyColor: n.multiplyColor,
          screenColor: n.screenColor,
          clipTo: n.clipTo,
          meshSpec: n.meshSpec,
          vertexCount: getMeshVertexCount(n.meshSpec),
        };
      }
      if (n.type === "warp_deformer") {
        return {
          id: n.id,
          type: n.type,
          name: n.name,
          parentId: n.parentId,
          bounds: n.bounds,
          cols: n.cols,
          rows: n.rows,
          interpolation: n.interpolation,
          controlPoints: n.controlPoints,
        };
      }
      return {
        id: n.id,
        type: n.type,
        name: n.name,
        parentId: n.parentId,
        position: n.position,
        rotation: n.rotation,
        scale: n.scale,
      };
    }),
    keyforms: project.keyforms,
    modifiers: project.modifiers,
    physics: project.physics,
    glue: project.glue ?? [],
    presetNames: Object.keys(project.presets),
    presets: project.presets,
    summary: {
      meshCount,
      deformerCount,
      keyformCount: project.keyforms.length,
      keyformProperties,
      curvedKeyformCount,
      tintedNodeIds,
    },
    validation,
  };
}

export function toolSceneInspectAtlas(args: {
  projectDir: string;
  maxSize?: number;
  padding?: number;
  powerOfTwo?: boolean;
  pose?: string;
  overrides?: Record<string, number>;
}) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;

  const items: AtlasRectInput[] = Object.entries(project.assets).map(([id, asset]) => ({
    id,
    width: asset.width,
    height: asset.height,
  }));
  const packed = packTextureAtlas(items, {
    maxSize: args.maxSize,
    padding: args.padding,
    powerOfTwo: args.powerOfTwo,
  });

  const pages = packed.pages.map((page) => {
    const usedArea = page.placements.reduce((sum, p) => sum + p.width * p.height, 0);
    const totalArea = Math.max(1, page.width * page.height);
    return {
      index: page.index,
      width: page.width,
      height: page.height,
      placementCount: page.placements.length,
      fillRatio: Math.round((usedArea / totalArea) * 10000) / 10000,
    };
  });

  const resolvedParams: Record<string, number> = {
    ...(args.pose ? (project.presets[args.pose] ?? {}) : {}),
    ...(args.overrides ?? {}),
  };
  const rt = new RigRuntime(project, getBuiltinModifierPlugins());
  const frame = rt.step(0, resolvedParams, false);
  const visibleMeshes = frame.meshes.filter((m) => m.visible && m.opacity > 0.001);

  const standaloneItems: RenderBatchItem[] = [];
  const atlasItems: RenderBatchItem[] = [];
  for (const m of visibleMeshes) {
    const maskTargetIds = m.clipTo?.targetIds ?? [];
    const maskKey = maskTargetIds.length > 0 ? maskTargetIds.join("\0") : "";
    const invertMask = Boolean(m.clipTo?.inverted);
    const vertexCount = Math.floor(m.vertices.length / 2);
    const placement = packed.placements[m.assetId];
    standaloneItems.push({
      id: m.nodeId,
      textureKey: `tex:${m.assetId}`,
      blendMode: m.blendMode,
      maskKey,
      maskTargetIds,
      invertMask,
      opacity: m.opacity,
      multiplyColor: m.multiplyColor,
      screenColor: m.screenColor,
      vertexCount,
    });
    atlasItems.push({
      id: m.nodeId,
      textureKey: placement ? `atlas:${placement.page}` : `tex:${m.assetId}`,
      blendMode: m.blendMode,
      maskKey,
      maskTargetIds,
      invertMask,
      opacity: m.opacity,
      multiplyColor: m.multiplyColor,
      screenColor: m.screenColor,
      vertexCount,
    });
  }

  const standaloneBatches = planRenderBatches(standaloneItems);
  const atlasBatches = planRenderBatches(atlasItems);

  let maskPassCount = 0;
  let lastMaskKey = "";
  for (const batch of atlasBatches) {
    if (batch.maskKey.length > 0 && batch.maskKey !== lastMaskKey) {
      maskPassCount++;
      lastMaskKey = batch.maskKey;
    }
  }

  const batchBreaks: Array<{ from: string; to: string; reasons: string[] }> = [];
  for (let i = 1; i < atlasBatches.length; i++) {
    const prev = atlasBatches[i - 1];
    const cur = atlasBatches[i];
    const reasons: string[] = [];
    if (prev.textureKey !== cur.textureKey) reasons.push("texture/atlasPage");
    if (prev.blendMode !== cur.blendMode) reasons.push("blendMode");
    if (prev.maskKey !== cur.maskKey || prev.invertMask !== cur.invertMask) reasons.push("mask");
    if (Math.abs(prev.opacity - cur.opacity) > 1e-6) reasons.push("opacity");
    if (!colorEqual4(prev.multiplyColor, cur.multiplyColor)) reasons.push("multiplyColor");
    if (!colorEqual4(prev.screenColor, cur.screenColor)) reasons.push("screenColor");
    if (reasons.length === 0) reasons.push("vertexLimit");
    const fromId = visibleMeshes[prev.itemIndices[prev.itemIndices.length - 1]]?.nodeId ?? "";
    const toId = visibleMeshes[cur.itemIndices[0]]?.nodeId ?? "";
    batchBreaks.push({ from: fromId, to: toId, reasons });
  }

  return {
    maxSize: packed.maxSize,
    padding: packed.padding,
    pageCount: packed.pages.length,
    pages,
    oversized: packed.oversized,
    placements: packed.placements,
    pose: args.pose ?? "default",
    renderEstimate: {
      visibleMeshCount: visibleMeshes.length,
      standaloneDrawCalls: standaloneBatches.length,
      atlasDrawCalls: atlasBatches.length,
      drawCallReduction: standaloneBatches.length - atlasBatches.length,
      maskPassCount,
      batchBreaks,
    },
  };
}

export function toolSceneApplyOps(args: { projectDir: string; ops: SceneOp[] }) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const { project: next, inverseOps, warnings } = applyOperations(project, args.ops);
  const validation = validateProject(next);
  if (!validation.ok) {
    return { applied: false, warnings, validation };
  }
  writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
  return {
    applied: true,
    appliedCount: args.ops.length,
    inverseOps,
    warnings,
    validation,
  };
}

export function toolRigAutoSetup(args: { projectDir: string }) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const ops = suggestAutoRigOps(project);
  const { project: next, inverseOps, warnings } = applyOperations(project, ops);
  const validation = validateProject(next);
  if (!validation.ok) {
    return { applied: false, opsCount: ops.length, warnings, validation };
  }
  writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
  return {
    applied: true,
    opsCount: ops.length,
    inverseOps,
    warnings,
    modifierCount: next.modifiers.length,
    validation,
  };
}

export function toolNodeSetTint(args: {
  projectDir: string;
  nodeId: string;
  multiplyColor?: Color4 | null;
  screenColor?: Color4 | null;
}) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const op: Extract<SceneOp, { op: "set_tint" }> = {
    op: "set_tint",
    nodeId: args.nodeId,
  };
  if ("multiplyColor" in args && args.multiplyColor !== undefined) {
    op.multiplyColor = args.multiplyColor;
  }
  if ("screenColor" in args && args.screenColor !== undefined) {
    op.screenColor = args.screenColor;
  }
  const { project: next, inverseOps, warnings } = applyOperations(project, [op]);
  const validation = validateProject(next);
  if (!validation.ok) {
    return {
      applied: false,
      nodeId: args.nodeId,
      multiplyColor: undefined,
      screenColor: undefined,
      inverseOps: [],
      warnings,
      validation,
    };
  }
  writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
  const updated = next.nodes.find((n) => n.id === args.nodeId);
  return {
    applied: true,
    nodeId: args.nodeId,
    multiplyColor: updated?.type === "mesh" ? updated.multiplyColor : undefined,
    screenColor: updated?.type === "mesh" ? updated.screenColor : undefined,
    inverseOps,
    warnings,
    validation,
  };
}

export function toolRigPatchKeyform(args: {
  projectDir: string;
  targetId: string;
  property: KeyformProperty;
  coords: Record<string, number>;
  value?: KeyformValue;
  sparseDeltas?: Array<{ index: number; delta: Vec2 }>;
  curve?: KeyformCurve | null;
  keyformId?: string;
  autoSeedRest?: boolean;
}) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const targetNode = project.nodes.find((n) => n.id === args.targetId);

  const roundedCoords: Record<string, number> = {};
  for (const k of Object.keys(args.coords).sort()) {
    roundedCoords[k] = round2(args.coords[k]);
  }

  const existing =
    (args.keyformId ? project.keyforms.find((k) => k.id === args.keyformId) : undefined) ??
    project.keyforms.find(
      (k) =>
        k.targetId === args.targetId &&
        k.property === args.property &&
        coordsMatch(k.coords, roundedCoords),
    );

  let nextValue: KeyformValue;
  let expectedLen: number | null = null;
  if (args.property === "vertex_deltas" && targetNode?.type === "mesh") {
    expectedLen = getMeshVertexCount(targetNode.meshSpec);
  } else if (args.property === "warp_deltas" && targetNode?.type === "warp_deformer") {
    expectedLen = targetNode.controlPoints.length;
  }

  if (args.sparseDeltas && args.sparseDeltas.length > 0) {
    if (args.property !== "vertex_deltas" && args.property !== "warp_deltas") {
      throw new Error(
        `sparseDeltas is only supported for vertex_deltas or warp_deltas, got "${args.property}"`,
      );
    }
    if (expectedLen === null) {
      throw new Error(
        `Target node "${args.targetId}" does not support "${args.property}" sparseDeltas`,
      );
    }
    const baseArr =
      Array.isArray(args.value)
        ? (args.value as Vec2[])
        : existing && Array.isArray(existing.value)
          ? (existing.value as Vec2[])
          : [];
    const patched: Vec2[] = Array.from({ length: expectedLen }, (_, i): Vec2 => {
      const p = baseArr[i];
      return p ? [p[0], p[1]] : [0, 0];
    });
    for (const entry of args.sparseDeltas) {
      if (!Number.isInteger(entry.index) || entry.index < 0 || entry.index >= expectedLen) {
        throw new Error(
          `sparseDeltas index ${entry.index} out of range [0, ${expectedLen - 1}] for "${args.targetId}"`,
        );
      }
      patched[entry.index] = [entry.delta[0], entry.delta[1]];
    }
    nextValue = patched;
  } else if (args.value !== undefined) {
    nextValue = args.value;
  } else if (existing) {
    nextValue = structuredClone(existing.value);
  } else {
    throw new Error(
      `Either value or sparseDeltas must be provided when creating a new keyform for "${args.targetId}.${args.property}"`,
    );
  }

  const nextCurve =
    args.curve === null
      ? undefined
      : args.curve !== undefined
        ? args.curve
        : existing?.curve;

  const usedIds = new Set(project.keyforms.map((k) => k.id));
  const ops: SceneOp[] = [];
  let seededRestKeyformId: string | undefined;

  if (
    args.autoSeedRest !== false &&
    !existing &&
    (args.property === "vertex_deltas" || args.property === "warp_deltas") &&
    expectedLen !== null
  ) {
    const paramMap = new Map(project.parameters.map((p) => [p.id, p]));
    const axes = Object.keys(roundedCoords).sort();
    const axisSig = axes.join(",");
    const hasSameSig = project.keyforms.some(
      (k) =>
        k.targetId === args.targetId &&
        k.property === args.property &&
        Object.keys(k.coords).sort().join(",") === axisSig,
    );
    const isAtRest = axes.every(
      (ax) => Math.abs(roundedCoords[ax] - (paramMap.get(ax)?.default ?? 0)) <= 1e-6,
    );
    if (!hasSameSig && !isAtRest && axes.length > 0) {
      const restCoords: Record<string, number> = {};
      for (const ax of axes) {
        restCoords[ax] = round2(paramMap.get(ax)?.default ?? 0);
      }
      seededRestKeyformId = nextUniqueId(
        usedIds,
        `kf_${args.targetId}_${args.property === "vertex_deltas" ? "vtx" : "warp"}_rest`,
      );
      usedIds.add(seededRestKeyformId);
      ops.push({
        op: "set_keyform",
        keyform: {
          id: seededRestKeyformId,
          targetId: args.targetId,
          property: args.property,
          coords: restCoords,
          value: Array.from({ length: expectedLen }, (): Vec2 => [0, 0]),
        },
      });
    }
  }

  const keyformId =
    existing?.id ??
    args.keyformId ??
    nextUniqueId(usedIds, `kf_${args.targetId}_${args.property}`);
  const nextKeyform: KeyformBinding = {
    id: keyformId,
    targetId: args.targetId,
    property: args.property,
    coords: roundedCoords,
    value: nextValue,
    ...(nextCurve !== undefined ? { curve: nextCurve } : {}),
  };
  ops.push({ op: "set_keyform", keyform: nextKeyform });

  const { project: next, inverseOps, warnings } = applyOperations(project, ops);
  const validation = validateProject(next);
  if (!validation.ok) {
    return {
      applied: false,
      keyformId,
      keyform: nextKeyform,
      seededRestKeyformId,
      inverseOps: [],
      warnings,
      validation,
    };
  }
  writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
  return {
    applied: true,
    keyformId,
    keyform: nextKeyform,
    seededRestKeyformId,
    inverseOps,
    warnings,
    validation,
  };
}

export function toolRigSynthesizeCorners(args: {
  projectDir: string;
  targetId: string;
  property: KeyformProperty;
  paramX?: string;
  paramY?: string;
  centerX?: number;
  centerY?: number;
  axes?: string[];
  centers?: Record<string, number>;
}) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  let ops: SceneOp[];
  if (args.axes && args.axes.length >= 2) {
    ops = buildCornerSynthesisOps(project, {
      targetId: args.targetId,
      property: args.property,
      axes: args.axes,
      centers: args.centers,
    });
  } else if (args.paramX && args.paramY) {
    ops = buildCornerSynthesisOps(project, {
      targetId: args.targetId,
      property: args.property,
      paramX: args.paramX,
      paramY: args.paramY,
      centerX: args.centerX,
      centerY: args.centerY,
    });
  } else {
    throw new Error("Provide either (paramX, paramY) for 2D synthesis or axes (length >= 2) for 3D+ synthesis.");
  }
  const { project: next, inverseOps, warnings } = applyOperations(project, ops);
  const validation = validateProject(next);
  if (!validation.ok) {
    return { applied: false, opsCount: ops.length, warnings, validation };
  }
  writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
  return {
    applied: true,
    opsCount: ops.length,
    inverseOps,
    warnings,
    keyformCount: next.keyforms.length,
    validation,
  };
}

export function toolModifierBake(args: { projectDir: string; modifierId: string }) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const next = bakeModifier(project, args.modifierId);
  const validation = validateProject(next);
  if (!validation.ok) {
    return { baked: false, validation };
  }
  writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
  return {
    baked: true,
    modifierId: args.modifierId,
    nodeCount: next.nodes.length,
    keyformCount: next.keyforms.length,
    physicsCount: next.physics.length,
    validation,
  };
}

export function toolProjectValidate(args: { projectDir: string }) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  return validateProject(project);
}

export async function toolRenderContactSheet(args: {
  projectDir: string;
  outputPath?: string;
  poses?: string[];
  poseOverrides?: Record<string, Record<string, number>>;
  useAtlas?: boolean;
}) {
  const out = args.outputPath ?? resolve(args.projectDir, "contact_sheet.png");
  return await renderContactSheet(args.projectDir, {
    outputPath: out,
    poses: args.poses,
    poseOverrides: args.poseOverrides,
    useAtlas: args.useAtlas,
  });
}

export async function toolRenderPoseFrame(args: {
  projectDir: string;
  outputPath?: string;
  pose?: string;
  overrides?: Record<string, number>;
  width?: number;
  height?: number;
  useAtlas?: boolean;
}) {
  const out = args.outputPath ?? resolve(args.projectDir, "pose_frame.png");
  return await renderPoseFrame(args.projectDir, {
    outputPath: out,
    pose: args.pose,
    overrides: args.overrides,
    width: args.width,
    height: args.height,
    useAtlas: args.useAtlas,
  });
}

export function toolProjectExportPlayer(args: {
  projectDir: string;
  outputDir: string;
  singleFile?: boolean;
}) {
  return exportStandalonePlayer(args.projectDir, args.outputDir, {
    singleFile: args.singleFile,
  });
}
