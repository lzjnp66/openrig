import { create } from "zustand";
import {
  buildCornerSynthesisOps,
  canvasToWarpLocal,
  createAutoGluePairs,
  defaultMeshGenerator,
  evaluateKeyforms,
  generateContourMeshFromRgba,
  getMeshVertexCount,
  RigRuntime,
} from "@openrig/core";
import { createDemoProjectRaw } from "@openrig/core/demo-raw";
import { inferSemanticRole, suggestAutoRigOps } from "@openrig/importers/auto-rig";
import { bakeModifier, getBuiltinModifierPlugins } from "@openrig/modifiers";
import {
  applyOperations,
  Color4,
  KeyformBinding,
  KeyformCurve,
  KeyformProperty,
  KeyformValue,
  MeshNode,
  migrateProject,
  OpenRigProject,
  ParameterDef,
  RotationDeformerNode,
  SceneNode,
  SceneOp,
  SmartModifier,
  validateProject,
  ValidationResult,
  Vec2,
  WarpBounds,
  WarpDeformerNode,
} from "@openrig/spec";
import {
  importPngFilesInBrowser,
  importProjectJsonInBrowser,
  importPsdInBrowser,
} from "../psdBrowser.js";

export type EditorMode = "beginner" | "advanced";

export type HistoryEntry =
  | { type: "ops"; inverseOps: SceneOp[] }
  | { type: "snapshot"; before: OpenRigProject; after: OpenRigProject };

export type RgbaUrlEncoder = (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
) => string;

const EMPTY_VALIDATION: ValidationResult = { ok: true, errors: [], warnings: [] };

const MODIFIER_PARAM_DEFS: Record<string, ParameterDef> = {
  ParamAngleX: { id: "ParamAngleX", name: "转头 X", min: -30, max: 30, default: 0, group: "头部" },
  ParamAngleY: { id: "ParamAngleY", name: "转头 Y", min: -30, max: 30, default: 0, group: "头部" },
  ParamAngleZ: { id: "ParamAngleZ", name: "歪头 Z", min: -30, max: 30, default: 0, group: "头部" },
  ParamBreath: { id: "ParamBreath", name: "呼吸", min: 0, max: 1, default: 0, group: "待机" },
  ParamEyeLOpen: { id: "ParamEyeLOpen", name: "左眼开合", min: 0, max: 1, default: 1, group: "眼部" },
  ParamEyeROpen: { id: "ParamEyeROpen", name: "右眼开合", min: 0, max: 1, default: 1, group: "眼部" },
  ParamEyeBallX: { id: "ParamEyeBallX", name: "眼球 X", min: -1, max: 1, default: 0, group: "眼部" },
  ParamEyeBallY: { id: "ParamEyeBallY", name: "眼球 Y", min: -1, max: 1, default: 0, group: "眼部" },
  ParamWind: { id: "ParamWind", name: "微风强度", min: -1, max: 1, default: 0, group: "物理" },
  ParamMouthOpenY: { id: "ParamMouthOpenY", name: "张嘴", min: 0, max: 1, default: 0, group: "口型" },
  ParamMouthForm: { id: "ParamMouthForm", name: "嘴型", min: -1, max: 1, default: 0, group: "口型" },
};

function round2(v: number): number {
  const n = Math.round(v * 100) / 100;
  return Object.is(n, -0) ? 0 : n;
}

function round3(v: number): number {
  const n = Math.round(v * 1000) / 1000;
  return Object.is(n, -0) ? 0 : n;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

function sanitizeColor4(color: Color4): Color4 {
  return [
    round3(clamp01(color[0])),
    round3(clamp01(color[1])),
    round3(clamp01(color[2])),
    round3(clamp01(color[3])),
  ];
}

export function buildUniformWarpGrid(
  bounds: WarpBounds,
  cols: number,
  rows: number,
): Vec2[] {
  const pts: Vec2[] = [];
  for (let r = 0; r < rows; r++) {
    const ty = rows > 1 ? r / (rows - 1) : 0;
    for (let c = 0; c < cols; c++) {
      const tx = cols > 1 ? c / (cols - 1) : 0;
      pts.push([
        round2(bounds.x + tx * bounds.width),
        round2(bounds.y + ty * bounds.height),
      ]);
    }
  }
  return pts;
}

function defaultEncodeRgbaToUrl(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): string {
  if (typeof document === "undefined") {
    throw new Error("defaultEncodeRgbaToUrl requires a browser DOM or custom encoder");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable");
  }
  const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL("image/png");
}

function loadImageRgbaInBrowser(
  url: string,
  expectedWidth: number,
  expectedHeight: number,
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const w = Math.max(1, img.naturalWidth || expectedWidth);
      const h = Math.max(1, img.naturalHeight || expectedHeight);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("2D canvas context unavailable"));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      resolve({ rgba: data, width: w, height: h });
    };
    img.onerror = () => reject(new Error(`Failed to load image for contour mesh: ${url}`));
    img.src = url;
  });
}

function nextUniqueId(existing: Set<string>, prefix: string): string {
  if (!existing.has(prefix)) return prefix;
  let i = 1;
  while (existing.has(`${prefix}_${i}`)) i++;
  return `${prefix}_${i}`;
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

interface EditorState {
  project: OpenRigProject | null;
  assetUrls: Record<string, string>;
  validation: ValidationResult;
  selectedNodeId: string | null;
  mode: EditorMode;
  activePose: string;
  autoAnimate: boolean;
  mouseTracking: boolean;
  webcamTracking: boolean;
  micLipSync: boolean;
  showWireframe: boolean;
  vertexEditMode: boolean;
  selectedVertexIndices: number[];
  paramOverrides: Record<string, number>;
  liveSyncConnected: boolean;
  statusMessage: string;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  activeTransactionKey: string | null;

  setProject: (project: OpenRigProject, assetUrls: Record<string, string>, syncStatus?: string) => void;
  applyExternalProject: (project: OpenRigProject, assetUrls?: Record<string, string>) => void;
  setSelectedNode: (id: string | null) => void;
  setMode: (mode: EditorMode) => void;
  setPose: (pose: string) => void;
  setAutoAnimate: (on: boolean) => void;
  setMouseTracking: (on: boolean) => void;
  setWebcamTracking: (on: boolean) => void;
  setMicLipSync: (on: boolean) => void;
  setShowWireframe: (on: boolean) => void;
  setVertexEditMode: (on: boolean) => void;
  setSelectedVertexIndices: (indices: number[]) => void;
  clearSelectedVertices: () => void;
  setParamOverride: (paramId: string, value: number) => void;
  resetParamOverrides: () => void;
  setLiveSyncConnected: (connected: boolean) => void;
  setStatusMessage: (msg: string) => void;

  commitOps: (ops: SceneOp[], label?: string, transactionKey?: string) => void;
  endTransaction: () => void;
  bake: (modifierId: string) => void;
  undo: () => void;
  redo: () => void;

  loadDemoProject: (encodeRgbaToUrl?: RgbaUrlEncoder) => Promise<void>;
  importPsdFile: (file: File) => Promise<void>;
  importPngFiles: (files: File[]) => Promise<void>;
  importProjectJsonFile: (file: File) => Promise<void>;
  runAutoRig: () => void;

  createDeformer: (kind: "warp_deformer" | "rotation_deformer", targetNodeId?: string) => void;
  deleteNode: (nodeId: string) => void;
  reorderNode: (nodeId: string, direction: "up" | "down") => void;

  recordKeyform: (
    targetId: string,
    property: KeyformProperty,
    coords: Record<string, number>,
    value: KeyformValue,
    curve?: KeyformCurve,
  ) => void;
  deleteKeyform: (keyformId: string) => void;
  updateKeyformCurve: (
    keyformId: string,
    curve: KeyformCurve | undefined,
    transactionKey?: string,
  ) => void;
  updateKeyformValue: (
    keyformId: string,
    value: KeyformValue,
    transactionKey?: string,
  ) => void;
  setNodeTint: (
    nodeId: string,
    tint: { multiplyColor?: Color4 | null; screenColor?: Color4 | null },
    transactionKey?: string,
  ) => void;
  synthesizeCorners: (
    targetId: string,
    property: KeyformProperty,
    paramX: string,
    paramY: string,
  ) => void;
  synthesizeMultiAxisCorners: (
    targetId: string,
    property: KeyformProperty,
    axes: string[],
  ) => void;
  updateWarpControlPoint: (
    warpId: string,
    index: number,
    canvasPt: Vec2,
    transactionKey?: string,
  ) => void;
  updateMeshVertexDeltas: (
    meshId: string,
    updates: Array<{ index: number; canvasPt: Vec2 }>,
    transactionKey?: string,
  ) => void;
  resetSelectedVertexDeltas: (meshId: string, indices?: number[]) => void;

  addParameter: (param: ParameterDef) => void;
  removeParameter: (parameterId: string) => void;
  addModifier: (type: SmartModifier["type"]) => void;
  removeModifier: (modifierId: string) => void;
  savePreset: (name: string, values?: Record<string, number>) => void;
  removePreset: (name: string) => void;
  createAutoGlue: (meshAId: string, meshBId: string, maxDistancePx?: number, name?: string) => void;
  removeGlue: (glueId: string) => void;
  regenerateContourMesh: (
    nodeId: string,
    density?: number,
    rgbaSource?: { rgba: Uint8Array | Uint8ClampedArray; width: number; height: number },
  ) => Promise<void>;
}

let saveTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
function persistToStudioIfConnected(project: OpenRigProject, connected: boolean): void {
  if (!connected) return;
  globalThis.clearTimeout(saveTimer);
  saveTimer = globalThis.setTimeout(() => {
    fetch("/api/project", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(project),
    }).catch(() => {});
  }, 150);
}

async function syncImportedBundleIfConnected(
  project: OpenRigProject,
  assetUrls: Record<string, string>,
  connected: boolean,
): Promise<{ project: OpenRigProject; assetUrls: Record<string, string> }> {
  if (!connected) return { project, assetUrls };
  try {
    const resp = await fetch("/api/import-bundle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project, assets: assetUrls }),
    });
    if (!resp.ok) return { project, assetUrls };
    const data = (await resp.json()) as {
      ok?: boolean;
      project?: OpenRigProject;
      assetUrls?: Record<string, string>;
    };
    if (data.project) {
      const migrated = migrateProject(data.project);
      return {
        project: migrated,
        assetUrls: data.assetUrls ?? assetUrls,
      };
    }
  } catch {
    // Fall back to local state if studio backend rejects or is unreachable
  }
  return { project, assetUrls };
}

export const useEditorStore = create<EditorState>((set, get) => ({
  project: null,
  assetUrls: {},
  validation: EMPTY_VALIDATION,
  selectedNodeId: null,
  mode: "beginner",
  activePose: "idle",
  autoAnimate: true,
  mouseTracking: true,
  webcamTracking: false,
  micLipSync: false,
  showWireframe: false,
  vertexEditMode: false,
  selectedVertexIndices: [],
  paramOverrides: {},
  liveSyncConnected: false,
  statusMessage: "正在加载工程…",
  undoStack: [],
  redoStack: [],
  activeTransactionKey: null,

  setProject: (rawProject, assetUrls, syncStatus) => {
    const project = migrateProject(rawProject);
    set({
      project,
      assetUrls,
      validation: validateProject(project),
      selectedNodeId: project.nodes[0]?.id ?? null,
      vertexEditMode: false,
      selectedVertexIndices: [],
      undoStack: [],
      redoStack: [],
      activeTransactionKey: null,
      paramOverrides: {},
      activePose: "idle",
      autoAnimate: true,
      statusMessage: syncStatus ?? `已载入：${project.meta.name}`,
    });
  },

  applyExternalProject: (rawProject, nextAssetUrls) => {
    const project = migrateProject(rawProject);
    set((state) => ({
      project,
      ...(nextAssetUrls ? { assetUrls: nextAssetUrls } : {}),
      validation: validateProject(project),
      activeTransactionKey: null,
      selectedNodeId:
        state.selectedNodeId && project.nodes.some((n) => n.id === state.selectedNodeId)
          ? state.selectedNodeId
          : (project.nodes[0]?.id ?? null),
      statusMessage: "已通过 Agent / CLI 实时热更新",
    }));
  },

  setSelectedNode: (selectedNodeId) =>
    set((s) =>
      s.selectedNodeId === selectedNodeId
        ? { selectedNodeId }
        : { selectedNodeId, selectedVertexIndices: [] },
    ),
  setMode: (mode) =>
    set({
      mode,
      showWireframe: mode === "advanced" ? get().showWireframe : false,
      ...(mode === "beginner" ? { vertexEditMode: false, selectedVertexIndices: [] } : {}),
    }),

  setPose: (pose) => {
    const project = get().project;
    if (pose === "idle") {
      set({ activePose: "idle", autoAnimate: true, paramOverrides: {} });
      return;
    }
    const preset = project?.presets[pose] ?? {};
    set({
      activePose: pose,
      autoAnimate: false,
      mouseTracking: false,
      paramOverrides: { ...preset },
    });
  },

  setAutoAnimate: (autoAnimate) => set({ autoAnimate }),
  setMouseTracking: (mouseTracking) => set({ mouseTracking }),
  setWebcamTracking: (webcamTracking) => set({ webcamTracking }),
  setMicLipSync: (micLipSync) => set({ micLipSync }),
  setShowWireframe: (showWireframe) => set({ showWireframe }),

  setVertexEditMode: (on) =>
    set(
      on
        ? { vertexEditMode: true, mode: "advanced", showWireframe: true }
        : { vertexEditMode: false, selectedVertexIndices: [] },
    ),

  setSelectedVertexIndices: (indices) => {
    const cleaned = Array.from(
      new Set(indices.filter((i) => Number.isInteger(i) && i >= 0)),
    ).sort((a, b) => a - b);
    set({ selectedVertexIndices: cleaned });
  },

  clearSelectedVertices: () => set({ selectedVertexIndices: [] }),

  setParamOverride: (paramId, value) =>
    set((s) => ({
      activePose: "custom",
      autoAnimate: false,
      mouseTracking: false,
      paramOverrides: { ...s.paramOverrides, [paramId]: value },
    })),

  resetParamOverrides: () =>
    set({
      activePose: "idle",
      autoAnimate: true,
      mouseTracking: true,
      paramOverrides: {},
    }),

  setLiveSyncConnected: (liveSyncConnected) => set({ liveSyncConnected }),
  setStatusMessage: (statusMessage) => set({ statusMessage }),

  commitOps: (ops, label, transactionKey) => {
    const { project, undoStack, liveSyncConnected, activeTransactionKey } = get();
    if (!project || ops.length === 0) return;

    const { project: next, inverseOps } = applyOperations(project, ops);
    const validation = validateProject(next);

    let nextUndoStack: HistoryEntry[];
    let nextTxKey: string | null = transactionKey ?? null;

    const top = undoStack[undoStack.length - 1];
    if (
      transactionKey &&
      activeTransactionKey === transactionKey &&
      top &&
      top.type === "ops"
    ) {
      const merged: HistoryEntry = {
        type: "ops",
        inverseOps: [...inverseOps, ...top.inverseOps],
      };
      nextUndoStack = [...undoStack.slice(0, -1), merged];
    } else {
      nextUndoStack = [...undoStack.slice(-79), { type: "ops", inverseOps }];
    }

    set({
      project: next,
      validation,
      undoStack: nextUndoStack,
      redoStack: [],
      activeTransactionKey: nextTxKey,
      statusMessage: label ?? `已应用 ${ops.length} 项修改`,
    });
    persistToStudioIfConnected(next, liveSyncConnected);
  },

  endTransaction: () => {
    if (get().activeTransactionKey !== null) {
      set({ activeTransactionKey: null });
    }
  },

  bake: (modifierId) => {
    const { project, undoStack, liveSyncConnected } = get();
    if (!project) return;
    const before = structuredClone(project);
    const after = bakeModifier(project, modifierId);
    const validation = validateProject(after);
    const entry: HistoryEntry = { type: "snapshot", before, after };
    set({
      project: after,
      validation,
      undoStack: [...undoStack.slice(-79), entry],
      redoStack: [],
      activeTransactionKey: null,
      mode: "advanced",
      statusMessage: `已展开修改器 ${modifierId} 为原生变形器与关键形`,
    });
    persistToStudioIfConnected(after, liveSyncConnected);
  },

  undo: () => {
    const { project, undoStack, redoStack, liveSyncConnected, selectedNodeId } = get();
    if (!project || undoStack.length === 0) return;
    const entry = undoStack[undoStack.length - 1];

    if (entry.type === "snapshot") {
      const prev = structuredClone(entry.before);
      set({
        project: prev,
        validation: validateProject(prev),
        undoStack: undoStack.slice(0, -1),
        redoStack: [...redoStack, entry],
        activeTransactionKey: null,
        selectedNodeId:
          selectedNodeId && prev.nodes.some((n) => n.id === selectedNodeId)
            ? selectedNodeId
            : (prev.nodes[0]?.id ?? null),
        statusMessage: "已撤销展开精修",
      });
      persistToStudioIfConnected(prev, liveSyncConnected);
      return;
    }

    const { project: prev, inverseOps: redoOps } = applyOperations(project, entry.inverseOps);
    set({
      project: prev,
      validation: validateProject(prev),
      undoStack: undoStack.slice(0, -1),
      redoStack: [...redoStack, { type: "ops", inverseOps: redoOps }],
      activeTransactionKey: null,
      selectedNodeId:
        selectedNodeId && prev.nodes.some((n) => n.id === selectedNodeId)
          ? selectedNodeId
          : (prev.nodes[0]?.id ?? null),
      statusMessage: "已撤销",
    });
    persistToStudioIfConnected(prev, liveSyncConnected);
  },

  redo: () => {
    const { project, undoStack, redoStack, liveSyncConnected, selectedNodeId } = get();
    if (!project || redoStack.length === 0) return;
    const entry = redoStack[redoStack.length - 1];

    if (entry.type === "snapshot") {
      const next = structuredClone(entry.after);
      set({
        project: next,
        validation: validateProject(next),
        undoStack: [...undoStack, entry],
        redoStack: redoStack.slice(0, -1),
        activeTransactionKey: null,
        selectedNodeId:
          selectedNodeId && next.nodes.some((n) => n.id === selectedNodeId)
            ? selectedNodeId
            : (next.nodes[0]?.id ?? null),
        statusMessage: "已重做展开精修",
      });
      persistToStudioIfConnected(next, liveSyncConnected);
      return;
    }

    const { project: next, inverseOps } = applyOperations(project, entry.inverseOps);
    set({
      project: next,
      validation: validateProject(next),
      undoStack: [...undoStack, { type: "ops", inverseOps }],
      redoStack: redoStack.slice(0, -1),
      activeTransactionKey: null,
      selectedNodeId:
        selectedNodeId && next.nodes.some((n) => n.id === selectedNodeId)
          ? selectedNodeId
          : (next.nodes[0]?.id ?? null),
      statusMessage: "已重做",
    });
    persistToStudioIfConnected(next, liveSyncConnected);
  },

  loadDemoProject: async (encodeRgbaToUrl = defaultEncodeRgbaToUrl) => {
    const rawBundle = createDemoProjectRaw({ rigged: true });
    const assetUrls: Record<string, string> = {};
    for (const layer of rawBundle.layers) {
      assetUrls[layer.id] = encodeRgbaToUrl(layer.rgba, layer.width, layer.height);
    }
    const synced = await syncImportedBundleIfConnected(
      rawBundle.project,
      assetUrls,
      get().liveSyncConnected,
    );
    get().setProject(
      synced.project,
      synced.assetUrls,
      `已载入示例立绘：${synced.project.meta.name}（${rawBundle.layers.length} 图层）`,
    );
  },

  importPsdFile: async (file) => {
    const bundle = await importPsdInBrowser(file);
    const synced = await syncImportedBundleIfConnected(
      bundle.project,
      bundle.assetUrls,
      get().liveSyncConnected,
    );
    get().setProject(synced.project, synced.assetUrls, `已导入 PSD：${file.name}`);
  },

  importPngFiles: async (files) => {
    const bundle = await importPngFilesInBrowser(files);
    const synced = await syncImportedBundleIfConnected(
      bundle.project,
      bundle.assetUrls,
      get().liveSyncConnected,
    );
    get().setProject(
      synced.project,
      synced.assetUrls,
      `已导入 ${Object.keys(synced.project.assets).length} 张 PNG 图层`,
    );
  },

  importProjectJsonFile: async (file) => {
    const project = await importProjectJsonInBrowser(file);
    const connected = get().liveSyncConnected;
    const assetUrls: Record<string, string> = {};
    if (connected) {
      const v = Date.now();
      for (const [id, def] of Object.entries(project.assets)) {
        assetUrls[id] = `/project/${def.path}?v=${v}`;
      }
      persistToStudioIfConnected(project, true);
    }
    get().setProject(project, assetUrls, `已打开工程：${file.name}`);
  },

  runAutoRig: () => {
    const project = get().project;
    if (!project) return;
    const ops = suggestAutoRigOps(project);
    if (ops.length === 0) {
      set({ statusMessage: "当前图层已完成智能绑定，无需额外修改" });
      return;
    }
    get().commitOps(ops, `已完成智能绑定（应用 ${ops.length} 项）`);
  },

  createDeformer: (kind, targetNodeId) => {
    const project = get().project;
    if (!project) return;

    const existingIds = new Set(project.nodes.map((n) => n.id));
    const targetNode = targetNodeId
      ? project.nodes.find((n) => n.id === targetNodeId)
      : undefined;

    let bounds: WarpBounds = {
      x: Math.round(project.meta.canvas.width * 0.25),
      y: Math.round(project.meta.canvas.height * 0.25),
      width: Math.max(80, Math.round(project.meta.canvas.width * 0.5)),
      height: Math.max(80, Math.round(project.meta.canvas.height * 0.5)),
    };
    let pivotPos: Vec2 = [
      Math.round(project.meta.canvas.width * 0.5),
      Math.round(project.meta.canvas.height * 0.5),
    ];

    if (targetNode) {
      if (targetNode.type === "mesh") {
        const asset = project.assets[targetNode.assetId];
        const w = Math.max(20, (asset?.width ?? 120) * Math.abs(targetNode.scale[0]));
        const h = Math.max(20, (asset?.height ?? 120) * Math.abs(targetNode.scale[1]));
        bounds = {
          x: round2(targetNode.position[0]),
          y: round2(targetNode.position[1]),
          width: round2(w),
          height: round2(h),
        };
        pivotPos = [
          round2(targetNode.position[0] + targetNode.pivot[0] * w),
          round2(targetNode.position[1] + targetNode.pivot[1] * h),
        ];
      } else if (targetNode.type === "warp_deformer") {
        bounds = { ...targetNode.bounds };
        pivotPos = [
          round2(bounds.x + bounds.width * 0.5),
          round2(bounds.y + bounds.height * 0.5),
        ];
      } else {
        bounds = {
          x: round2(targetNode.position[0] - 80),
          y: round2(targetNode.position[1] - 80),
          width: 160,
          height: 160,
        };
        pivotPos = [targetNode.position[0], targetNode.position[1]];
      }
    }

    const parentId = targetNode ? targetNode.parentId : null;
    let newNode: SceneNode;
    if (kind === "warp_deformer") {
      const id = nextUniqueId(existingIds, targetNode ? `warp_${targetNode.id}` : "warp_deformer");
      const cols = 3;
      const rows = 3;
      newNode = {
        id,
        type: "warp_deformer",
        name: targetNode ? `${targetNode.name} 弯曲笼` : "弯曲变形笼",
        parentId,
        bounds,
        cols,
        rows,
        interpolation: "bilinear",
        controlPoints: buildUniformWarpGrid(bounds, cols, rows),
      };
    } else {
      const id = nextUniqueId(existingIds, targetNode ? `rot_${targetNode.id}` : "rot_deformer");
      newNode = {
        id,
        type: "rotation_deformer",
        name: targetNode ? `${targetNode.name} 旋转笼` : "旋转变形笼",
        parentId,
        position: pivotPos,
        rotation: 0,
        scale: [1, 1],
      };
    }

    const ops: SceneOp[] = [{ op: "upsert_node", node: newNode }];
    if (targetNode) {
      ops.push({ op: "set_parent", nodeId: targetNode.id, parentId: newNode.id });
    }

    get().commitOps(
      ops,
      kind === "warp_deformer" ? `已创建弯曲笼 ${newNode.name}` : `已创建旋转笼 ${newNode.name}`,
    );
    set({ selectedNodeId: newNode.id });
  },

  deleteNode: (nodeId) => {
    const project = get().project;
    if (!project) return;
    const node = project.nodes.find((n) => n.id === nodeId);
    if (!node) return;

    const ops: SceneOp[] = [];

    for (const child of project.nodes) {
      if (child.parentId === nodeId) {
        ops.push({ op: "set_parent", nodeId: child.id, parentId: node.parentId });
      }
      if (child.type === "mesh" && child.clipTo?.targetIds.includes(nodeId)) {
        const remaining = child.clipTo.targetIds.filter((id) => id !== nodeId);
        ops.push({
          op: "set_clip",
          nodeId: child.id,
          clipTo:
            remaining.length > 0
              ? { ...child.clipTo, targetIds: remaining }
              : undefined,
        });
      }
    }

    for (const kf of project.keyforms) {
      if (kf.targetId === nodeId) {
        ops.push({ op: "remove_keyform", keyformId: kf.id });
      }
    }

    for (const g of project.glue ?? []) {
      if (g.meshAId === nodeId || g.meshBId === nodeId) {
        ops.push({ op: "remove_glue", glueId: g.id });
      }
    }

    for (const mod of project.modifiers) {
      if (mod.type === "head_parallax" && mod.headNodeId === nodeId) {
        ops.push({ op: "remove_modifier", modifierId: mod.id });
        continue;
      }
      const strip = (arr: string[]) => arr.filter((id) => id !== nodeId);
      if (mod.type === "breath") {
        const bodyIds = strip(mod.bodyIds);
        const headIds = strip(mod.headIds);
        if (bodyIds.length !== mod.bodyIds.length || headIds.length !== mod.headIds.length) {
          ops.push({ op: "upsert_modifier", modifier: { ...mod, bodyIds, headIds } });
        }
      } else if (mod.type === "blink") {
        const leftEyeIds = strip(mod.leftEyeIds);
        const rightEyeIds = strip(mod.rightEyeIds);
        const leftEyelidIds = strip(mod.leftEyelidIds);
        const rightEyelidIds = strip(mod.rightEyelidIds);
        if (
          leftEyeIds.length !== mod.leftEyeIds.length ||
          rightEyeIds.length !== mod.rightEyeIds.length ||
          leftEyelidIds.length !== mod.leftEyelidIds.length ||
          rightEyelidIds.length !== mod.rightEyelidIds.length
        ) {
          ops.push({
            op: "upsert_modifier",
            modifier: { ...mod, leftEyeIds, rightEyeIds, leftEyelidIds, rightEyelidIds },
          });
        }
      } else if (mod.type === "hair_sway") {
        const targetIds = strip(mod.targetIds);
        if (targetIds.length !== mod.targetIds.length) {
          ops.push({ op: "upsert_modifier", modifier: { ...mod, targetIds } });
        }
      } else if (mod.type === "head_parallax") {
        const affectedIds = strip(mod.affectedIds);
        const pupilIds = strip(mod.pupilIds);
        if (affectedIds.length !== mod.affectedIds.length || pupilIds.length !== mod.pupilIds.length) {
          ops.push({ op: "upsert_modifier", modifier: { ...mod, affectedIds, pupilIds } });
        }
      } else if (mod.type === "lip_sync") {
        const mouthIds = strip(mod.mouthIds);
        const jawIds = strip(mod.jawIds);
        if (mouthIds.length !== mod.mouthIds.length || jawIds.length !== mod.jawIds.length) {
          ops.push({ op: "upsert_modifier", modifier: { ...mod, mouthIds, jawIds } });
        }
      }
    }

    ops.push({ op: "remove_node", nodeId });
    get().commitOps(ops, `已删除节点 ${node.name}`);

    if (get().selectedNodeId === nodeId) {
      const remaining = get().project?.nodes ?? [];
      set({ selectedNodeId: remaining[0]?.id ?? null, selectedVertexIndices: [] });
    }
  },

  reorderNode: (nodeId, direction) => {
    const project = get().project;
    if (!project) return;
    const meshes = project.nodes
      .filter((n): n is MeshNode => n.type === "mesh")
      .sort((a, b) => b.drawOrder - a.drawOrder);
    const idx = meshes.findIndex((m) => m.id === nodeId);
    if (idx < 0) return;

    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= meshes.length) return;

    const cur = meshes[idx];
    const adj = meshes[swapIdx];
    let curOrder = adj.drawOrder;
    let adjOrder = cur.drawOrder;
    if (curOrder === adjOrder) {
      curOrder = direction === "up" ? adj.drawOrder + 1 : adj.drawOrder - 1;
    }

    get().commitOps(
      [
        { op: "set_draw_order", nodeId: cur.id, drawOrder: curOrder },
        { op: "set_draw_order", nodeId: adj.id, drawOrder: adjOrder },
      ],
      `已调整 ${cur.name} 绘制顺序`,
    );
  },

  recordKeyform: (targetId, property, coords, value, curve) => {
    const project = get().project;
    if (!project) return;
    const roundedCoords: Record<string, number> = {};
    for (const k of Object.keys(coords).sort()) {
      roundedCoords[k] = round2(coords[k]);
    }
    const existing = project.keyforms.find(
      (kf) =>
        kf.targetId === targetId &&
        kf.property === property &&
        coordsMatch(kf.coords, roundedCoords),
    );
    const id =
      existing?.id ??
      nextUniqueId(
        new Set(project.keyforms.map((k) => k.id)),
        `kf_${targetId}_${property}`,
      );
    const nextCurve = curve ?? existing?.curve;
    const keyform: KeyformBinding = {
      id,
      targetId,
      property,
      coords: roundedCoords,
      value,
      ...(nextCurve !== undefined ? { curve: nextCurve } : {}),
    };
    get().commitOps([{ op: "set_keyform", keyform }], `已记录关键形 ${property}`);
  },

  deleteKeyform: (keyformId) => {
    get().commitOps([{ op: "remove_keyform", keyformId }], "已删除关键形");
  },

  updateKeyformCurve: (keyformId, curve, transactionKey) => {
    const project = get().project;
    if (!project) return;
    const kf = project.keyforms.find((k) => k.id === keyformId);
    if (!kf) return;
    const nextKf: KeyformBinding = structuredClone(kf);
    if (curve === undefined) {
      delete nextKf.curve;
    } else if (Array.isArray(curve)) {
      if (curve.some((n) => !Number.isFinite(n))) return;
      nextKf.curve = [
        round3(clamp01(curve[0])),
        round3(curve[1]),
        round3(clamp01(curve[2])),
        round3(curve[3]),
      ];
    } else {
      nextKf.curve = curve;
    }
    get().commitOps(
      [{ op: "set_keyform", keyform: nextKf }],
      "已更新关键形曲线",
      transactionKey,
    );
  },

  updateKeyformValue: (keyformId, value, transactionKey) => {
    const project = get().project;
    if (!project) return;
    const kf = project.keyforms.find((k) => k.id === keyformId);
    if (!kf) return;
    get().commitOps(
      [{ op: "set_keyform", keyform: { ...kf, value } }],
      "已更新关键形数值",
      transactionKey,
    );
  },

  setNodeTint: (nodeId, tint, transactionKey) => {
    const project = get().project;
    if (!project) return;
    const node = project.nodes.find((n) => n.id === nodeId);
    if (!node || node.type !== "mesh") return;
    const op: Extract<SceneOp, { op: "set_tint" }> = { op: "set_tint", nodeId };
    if ("multiplyColor" in tint) {
      op.multiplyColor =
        tint.multiplyColor === null || tint.multiplyColor === undefined
          ? null
          : sanitizeColor4(tint.multiplyColor);
    }
    if ("screenColor" in tint) {
      op.screenColor =
        tint.screenColor === null || tint.screenColor === undefined
          ? null
          : sanitizeColor4(tint.screenColor);
    }
    get().commitOps([op], "已更新图层染色", transactionKey);
  },

  synthesizeCorners: (targetId, property, paramX, paramY) => {
    const project = get().project;
    if (!project) return;
    const px = project.parameters.find((p) => p.id === paramX);
    const py = project.parameters.find((p) => p.id === paramY);
    const ops = buildCornerSynthesisOps(project, {
      targetId,
      property,
      paramX,
      paramY,
      centerX: px?.default ?? 0,
      centerY: py?.default ?? 0,
    });
    if (ops.length === 0) {
      set({ statusMessage: "暂无可合成的 1D/2D 关键形" });
      return;
    }
    get().commitOps(ops, `已完成 ${paramX} × ${paramY} 2D 四角合成`);
  },

  synthesizeMultiAxisCorners: (targetId, property, axes) => {
    const project = get().project;
    if (!project) return;
    const uniqueAxes = Array.from(new Set(axes.filter(Boolean)));
    if (uniqueAxes.length < 2) {
      set({ statusMessage: "至少需要选择 2 个不同的驱动参数" });
      return;
    }
    const ops = buildCornerSynthesisOps(project, {
      targetId,
      property,
      axes: uniqueAxes,
    });
    if (ops.length === 0) {
      set({ statusMessage: "暂无可合成的多轴关键形" });
      return;
    }
    get().commitOps(ops, `已完成 ${uniqueAxes.join(" × ")} 多维角点合成`);
  },

  updateWarpControlPoint: (warpId, index, canvasPt, transactionKey) => {
    const { project, paramOverrides } = get();
    if (!project) return;
    const node = project.nodes.find((n) => n.id === warpId);
    if (!node || node.type !== "warp_deformer") return;
    if (index < 0 || index >= node.controlPoints.length) return;

    const paramMap = new Map(project.parameters.map((p) => [p.id, p]));
    const effectiveParams: Record<string, number> = {};
    for (const p of project.parameters) effectiveParams[p.id] = p.default;
    for (const [k, v] of Object.entries(paramOverrides)) effectiveParams[k] = v;

    const localPt = canvasToWarpLocal(canvasPt, warpId, project, effectiveParams);

    const posedAxes = Object.keys(paramOverrides)
      .filter((k) => {
        const def = paramMap.get(k)?.default ?? 0;
        return Math.abs(paramOverrides[k] - def) > 1e-6;
      })
      .sort();

    if (posedAxes.length === 0) {
      const pts = node.controlPoints.map((p): Vec2 => [p[0], p[1]]);
      pts[index] = [round2(localPt[0]), round2(localPt[1])];
      get().commitOps(
        [{ op: "set_warp_points", nodeId: warpId, controlPoints: pts }],
        "已调整变形笼控制点",
        transactionKey,
      );
      return;
    }

    const existingWarps = project.keyforms.filter(
      (kf) => kf.targetId === warpId && kf.property === "warp_deltas",
    );

    const axisSet = new Set<string>(posedAxes);
    for (const kf of existingWarps) {
      for (const k of Object.keys(kf.coords)) axisSet.add(k);
    }
    const axes = Array.from(axisSet).sort();

    const ops: SceneOp[] = [];
    const normalizedBindings: KeyformBinding[] = existingWarps.map((kf) => {
      const missing = axes.some((ax) => !(ax in kf.coords));
      if (!missing) return kf;
      const paddedCoords: Record<string, number> = {};
      for (const ax of axes) {
        paddedCoords[ax] =
          ax in kf.coords ? kf.coords[ax] : round2(paramMap.get(ax)?.default ?? 0);
      }
      const updated: KeyformBinding = { ...kf, coords: paddedCoords };
      ops.push({ op: "set_keyform", keyform: updated });
      return updated;
    });

    const pointCount = node.controlPoints.length;
    const makeZeroDeltas = (): Vec2[] =>
      Array.from({ length: pointCount }, (): Vec2 => [0, 0]);

    if (normalizedBindings.length === 0) {
      const restCoords: Record<string, number> = {};
      for (const ax of axes) {
        restCoords[ax] = round2(paramMap.get(ax)?.default ?? 0);
      }
      const restKf: KeyformBinding = {
        id: nextUniqueId(
          new Set(project.keyforms.map((k) => k.id)),
          `kf_${warpId}_warp_rest`,
        ),
        targetId: warpId,
        property: "warp_deltas",
        coords: restCoords,
        value: makeZeroDeltas(),
      };
      ops.push({ op: "set_keyform", keyform: restKf });
      normalizedBindings.push(restKf);
    }

    const targetCoords: Record<string, number> = {};
    for (const ax of axes) {
      targetCoords[ax] = round2(effectiveParams[ax] ?? 0);
    }

    const restPt = node.controlPoints[index];
    const delta: Vec2 = [round2(localPt[0] - restPt[0]), round2(localPt[1] - restPt[1])];

    const match = normalizedBindings.find((kf) => coordsMatch(kf.coords, targetCoords));
    if (match) {
      const prevArr = Array.isArray(match.value) ? (match.value as Vec2[]) : [];
      const nextDeltas: Vec2[] = Array.from({ length: pointCount }, (_, i): Vec2 => {
        const p = prevArr[i];
        return p ? [p[0], p[1]] : [0, 0];
      });
      nextDeltas[index] = delta;
      ops.push({
        op: "set_keyform",
        keyform: { ...match, coords: targetCoords, value: nextDeltas },
      });
    } else {
      const nextDeltas = makeZeroDeltas();
      nextDeltas[index] = delta;
      const usedIds = new Set([
        ...project.keyforms.map((k) => k.id),
        ...normalizedBindings.map((k) => k.id),
      ]);
      const coordSlug = axes.map((a) => `${a}_${targetCoords[a]}`).join("_");
      ops.push({
        op: "set_keyform",
        keyform: {
          id: nextUniqueId(usedIds, `kf_${warpId}_warp_${coordSlug}`),
          targetId: warpId,
          property: "warp_deltas",
          coords: targetCoords,
          value: nextDeltas,
        },
      });
    }

    get().commitOps(ops, "已调整姿态变形笼偏移", transactionKey);
  },

  updateMeshVertexDeltas: (meshId, updates, transactionKey) => {
    const { project, paramOverrides } = get();
    if (!project || updates.length === 0) return;
    const node = project.nodes.find((n) => n.id === meshId);
    if (!node || node.type !== "mesh") return;
    const asset = project.assets[node.assetId];
    if (!asset) return;
    if (project.parameters.length === 0) {
      set({ statusMessage: "请先添加至少一个驱动参数后再编辑顶点关键形" });
      return;
    }

    const meshData = defaultMeshGenerator.generate(node, asset);
    const vertexCount = getMeshVertexCount(node.meshSpec);

    const paramMap = new Map(project.parameters.map((p) => [p.id, p]));
    const effectiveParams: Record<string, number> = {};
    for (const p of project.parameters) effectiveParams[p.id] = p.default;
    for (const [k, v] of Object.entries(paramOverrides)) effectiveParams[k] = v;

    const posedAxes = Object.keys(paramOverrides)
      .filter((k) => {
        const def = paramMap.get(k)?.default ?? 0;
        return Math.abs(paramOverrides[k] - def) > 1e-6;
      })
      .sort();

    const existingVds = project.keyforms.filter(
      (kf) => kf.targetId === meshId && kf.property === "vertex_deltas",
    );

    const axisSet = new Set<string>(posedAxes);
    for (const kf of existingVds) {
      for (const k of Object.keys(kf.coords)) axisSet.add(k);
    }
    if (axisSet.size === 0) {
      axisSet.add(project.parameters[0].id);
    }
    const axes = Array.from(axisSet).sort();

    const ops: SceneOp[] = [];
    const normalizedBindings: KeyformBinding[] = existingVds.map((kf) => {
      const missing = axes.some((ax) => !(ax in kf.coords));
      if (!missing) return kf;
      const paddedCoords: Record<string, number> = {};
      for (const ax of axes) {
        paddedCoords[ax] =
          ax in kf.coords ? kf.coords[ax] : round2(paramMap.get(ax)?.default ?? 0);
      }
      const updated: KeyformBinding = { ...kf, coords: paddedCoords };
      ops.push({ op: "set_keyform", keyform: updated });
      return updated;
    });

    const makeZeroDeltas = (): Vec2[] =>
      Array.from({ length: vertexCount }, (): Vec2 => [0, 0]);

    const usedIds = new Set<string>([
      ...project.keyforms.map((k) => k.id),
      ...normalizedBindings.map((k) => k.id),
    ]);

    if (normalizedBindings.length === 0 && posedAxes.length > 0) {
      const restCoords: Record<string, number> = {};
      for (const ax of axes) {
        restCoords[ax] = round2(paramMap.get(ax)?.default ?? 0);
      }
      const restId = nextUniqueId(usedIds, `kf_${meshId}_vtx_rest`);
      usedIds.add(restId);
      const restKf: KeyformBinding = {
        id: restId,
        targetId: meshId,
        property: "vertex_deltas",
        coords: restCoords,
        value: makeZeroDeltas(),
      };
      ops.push({ op: "set_keyform", keyform: restKf });
      normalizedBindings.push(restKf);
    }

    const targetCoords: Record<string, number> = {};
    for (const ax of axes) {
      targetCoords[ax] = round2(effectiveParams[ax] ?? 0);
    }

    const match = normalizedBindings.find((kf) => coordsMatch(kf.coords, targetCoords));
    let nextDeltas: Vec2[];
    if (match && Array.isArray(match.value)) {
      const prevArr = match.value as Vec2[];
      nextDeltas = Array.from({ length: vertexCount }, (_, i): Vec2 => {
        const p = prevArr[i];
        return p ? [p[0], p[1]] : [0, 0];
      });
    } else {
      const evaluated = evaluateKeyforms(normalizedBindings, effectiveParams).get(meshId)
        ?.vertex_deltas;
      if (Array.isArray(evaluated)) {
        const prevArr = evaluated as Vec2[];
        nextDeltas = Array.from({ length: vertexCount }, (_, i): Vec2 => {
          const p = prevArr[i];
          return p ? [round2(p[0]), round2(p[1])] : [0, 0];
        });
      } else {
        nextDeltas = makeZeroDeltas();
      }
    }

    const rt = new RigRuntime(project, getBuiltinModifierPlugins());
    let applied = 0;
    for (const { index, canvasPt } of updates) {
      if (index < 0 || index >= vertexCount) continue;
      const localPt = rt.canvasToMeshLocal(canvasPt, meshId, effectiveParams);
      const restX = meshData.vertices[index * 2];
      const restY = meshData.vertices[index * 2 + 1];
      nextDeltas[index] = [round2(localPt[0] - restX), round2(localPt[1] - restY)];
      applied++;
    }
    if (applied === 0) return;

    if (match) {
      ops.push({
        op: "set_keyform",
        keyform: { ...match, coords: targetCoords, value: nextDeltas },
      });
    } else {
      const coordSlug = axes.map((a) => `${a}_${targetCoords[a]}`).join("_");
      const id = nextUniqueId(usedIds, `kf_${meshId}_vtx_${coordSlug}`);
      ops.push({
        op: "set_keyform",
        keyform: {
          id,
          targetId: meshId,
          property: "vertex_deltas",
          coords: targetCoords,
          value: nextDeltas,
        },
      });
    }

    get().commitOps(
      ops,
      posedAxes.length > 0 ? "已调整姿态网格顶点偏移" : "已记录默认姿态网格顶点偏移",
      transactionKey,
    );
  },

  resetSelectedVertexDeltas: (meshId, indices) => {
    const { project, paramOverrides } = get();
    if (!project) return;
    const node = project.nodes.find((n) => n.id === meshId);
    if (!node || node.type !== "mesh") return;

    const existingVds = project.keyforms.filter(
      (kf) => kf.targetId === meshId && kf.property === "vertex_deltas",
    );
    if (existingVds.length === 0) {
      set({ statusMessage: "当前姿态没有可归零的顶点偏移" });
      return;
    }

    const paramMap = new Map(project.parameters.map((p) => [p.id, p]));
    const effectiveParams: Record<string, number> = {};
    for (const p of project.parameters) effectiveParams[p.id] = p.default;
    for (const [k, v] of Object.entries(paramOverrides)) effectiveParams[k] = v;

    const posedAxes = Object.keys(paramOverrides)
      .filter((k) => Math.abs(paramOverrides[k] - (paramMap.get(k)?.default ?? 0)) > 1e-6)
      .sort();

    const axisSet = new Set<string>(posedAxes);
    for (const kf of existingVds) {
      for (const k of Object.keys(kf.coords)) axisSet.add(k);
    }
    const axes = Array.from(axisSet).sort();
    const targetCoords: Record<string, number> = {};
    for (const ax of axes) {
      targetCoords[ax] = round2(effectiveParams[ax] ?? 0);
    }

    const match = existingVds.find((kf) => coordsMatch(kf.coords, targetCoords));
    if (!match || !Array.isArray(match.value)) {
      set({ statusMessage: "当前姿态没有可归零的顶点偏移" });
      return;
    }

    const vertexCount = getMeshVertexCount(node.meshSpec);
    const prevArr = match.value as Vec2[];
    const nextDeltas: Vec2[] = Array.from({ length: vertexCount }, (_, i): Vec2 => {
      const p = prevArr[i];
      return p ? [p[0], p[1]] : [0, 0];
    });
    if (indices && indices.length > 0) {
      for (const idx of indices) {
        if (idx >= 0 && idx < vertexCount) {
          nextDeltas[idx] = [0, 0];
        }
      }
    } else {
      for (let i = 0; i < vertexCount; i++) {
        nextDeltas[i] = [0, 0];
      }
    }

    get().commitOps(
      [{ op: "set_keyform", keyform: { ...match, value: nextDeltas } }],
      indices && indices.length > 0
        ? `已归零 ${indices.length} 个顶点偏移`
        : "已归零全部顶点偏移",
    );
  },

  addParameter: (param) => {
    get().commitOps([{ op: "upsert_parameter", parameter: param }], `已添加参数 ${param.name}`);
  },

  removeParameter: (parameterId) => {
    const overrides = { ...get().paramOverrides };
    delete overrides[parameterId];
    set({ paramOverrides: overrides });
    get().commitOps([{ op: "remove_parameter", parameterId }], `已删除参数 ${parameterId}`);
  },

  addModifier: (type) => {
    const project = get().project;
    if (!project) return;
    const meshes = project.nodes.filter((n): n is MeshNode => n.type === "mesh");
    const roleOf = (m: MeshNode) =>
      m.semanticRole && m.semanticRole !== "custom" ? m.semanticRole : inferSemanticRole(m.name);
    const byRole = (roles: string[]) =>
      meshes.filter((m) => roles.includes(roleOf(m))).map((m) => m.id);

    const existingModIds = new Set(project.modifiers.map((m) => m.id));
    const id = nextUniqueId(existingModIds, `mod_${type}`);
    const existingParamIds = new Set(project.parameters.map((p) => p.id));
    const ops: SceneOp[] = [];
    const ensureParam = (paramId: string) => {
      if (!existingParamIds.has(paramId) && MODIFIER_PARAM_DEFS[paramId]) {
        existingParamIds.add(paramId);
        ops.push({ op: "upsert_parameter", parameter: { ...MODIFIER_PARAM_DEFS[paramId] } });
      }
    };

    let modifier: SmartModifier;
    if (type === "breath") {
      ensureParam("ParamBreath");
      modifier = {
        id,
        type: "breath",
        enabled: true,
        bodyIds: byRole(["body"]),
        headIds: byRole(["head"]),
        amplitudeY: 7,
        scaleAmp: 0.018,
        periodSec: 3.4,
      };
    } else if (type === "blink") {
      ensureParam("ParamEyeLOpen");
      ensureParam("ParamEyeROpen");
      modifier = {
        id,
        type: "blink",
        enabled: true,
        leftEyeIds: byRole(["eye_white_l", "pupil_l"]),
        rightEyeIds: byRole(["eye_white_r", "pupil_r"]),
        leftEyelidIds: byRole(["eyelid_l"]),
        rightEyelidIds: byRole(["eyelid_r"]),
        mode: "squash",
        autoIntervalSec: 3.6,
        blinkDurationSec: 0.18,
      };
    } else if (type === "hair_sway") {
      ensureParam("ParamWind");
      modifier = {
        id,
        type: "hair_sway",
        enabled: true,
        targetIds: byRole(["hair_back", "hair_front_l", "hair_front_r", "hair_front_c"]),
        anchorEdge: "top",
        amplitudePx: 26,
        stiffness: 24,
        damping: 3.8,
        windStrength: 0.55,
        phaseOffset: 0,
        cols: 3,
        rows: 4,
      };
    } else if (type === "head_parallax") {
      ensureParam("ParamAngleX");
      ensureParam("ParamAngleY");
      const headId =
        byRole(["head"])[0] ??
        project.nodes.find((n) => n.type === "rotation_deformer" || n.type === "mesh")?.id;
      if (!headId) {
        set({ statusMessage: "无法添加头部视差：工程中尚无可用节点" });
        return;
      }
      modifier = {
        id,
        type: "head_parallax",
        enabled: true,
        headNodeId: headId,
        affectedIds: byRole([
          "hair_back",
          "ear_l",
          "ear_r",
          "eye_white_l",
          "eye_white_r",
          "eyelid_l",
          "eyelid_r",
          "eyebrow_l",
          "eyebrow_r",
          "mouth",
          "hair_front_l",
          "hair_front_r",
          "hair_front_c",
        ]),
        rangeX: 18,
        rangeY: 11,
        tiltDeg: 5.5,
        pupilIds: byRole(["pupil_l", "pupil_r"]),
        pupilRangePx: 11,
      };
    } else {
      ensureParam("ParamMouthOpenY");
      ensureParam("ParamMouthForm");
      modifier = {
        id,
        type: "lip_sync",
        enabled: true,
        mouthIds: byRole(["mouth"]),
        jawIds: [],
        openScaleY: 1.65,
        openOffsetY: 4,
        smileScaleX: 1.14,
        smileOffsetY: -2.5,
        jawDropPx: 6,
      };
    }

    ops.push({ op: "upsert_modifier", modifier });
    get().commitOps(ops, `已添加修改器 ${type}`);
  },

  removeModifier: (modifierId) => {
    get().commitOps([{ op: "remove_modifier", modifierId }], `已删除修改器 ${modifierId}`);
  },

  savePreset: (name, values) => {
    const project = get().project;
    if (!project) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const presetValues: Record<string, number> = values
      ? { ...values }
      : { ...get().paramOverrides };
    get().commitOps(
      [{ op: "save_preset", name: trimmed, values: presetValues }],
      `已保存预设：${trimmed}`,
    );
    set({ activePose: trimmed });
  },

  removePreset: (name) => {
    if (get().activePose === name) {
      set({ activePose: "idle", autoAnimate: true, paramOverrides: {} });
    }
    get().commitOps([{ op: "remove_preset", name }], `已删除预设：${name}`);
  },

  createAutoGlue: (meshAId, meshBId, maxDistancePx = 8, name) => {
    const project = get().project;
    if (!project || meshAId === meshBId) return;
    const rt = new RigRuntime(project, getBuiltinModifierPlugins());
    const frame = rt.step(0, {}, false);
    const pairs = createAutoGluePairs(frame, meshAId, meshBId, maxDistancePx);
    const existingIds = new Set((project.glue ?? []).map((g) => g.id));
    const id = nextUniqueId(existingIds, `glue_${meshAId}_${meshBId}`);
    const meshA = project.nodes.find((n) => n.id === meshAId);
    const meshB = project.nodes.find((n) => n.id === meshBId);
    get().commitOps(
      [
        {
          op: "upsert_glue",
          glue: {
            id,
            name: name ?? `${meshA?.name ?? meshAId} ↔ ${meshB?.name ?? meshBId}`,
            enabled: true,
            meshAId,
            meshBId,
            bias: 0.5,
            strength: 1,
            pairs,
          },
        },
      ],
      `已创建缝合约束（匹配 ${pairs.length} 对顶点）`,
    );
  },

  removeGlue: (glueId) => {
    get().commitOps([{ op: "remove_glue", glueId }], `已移除缝合约束 ${glueId}`);
  },

  regenerateContourMesh: async (nodeId, density = 8, rgbaSource) => {
    const { project, assetUrls } = get();
    if (!project) return;
    const node = project.nodes.find((n) => n.id === nodeId);
    if (!node || node.type !== "mesh") return;
    const asset = project.assets[node.assetId];
    if (!asset) return;

    let rgbaData = rgbaSource;
    if (!rgbaData) {
      const url = assetUrls[node.assetId];
      if (!url) {
        set({ statusMessage: "找不到图层贴图，无法生成轮廓网格" });
        return;
      }
      rgbaData = await loadImageRgbaInBrowser(url, asset.width, asset.height);
    }

    const res = generateContourMeshFromRgba(
      rgbaData.rgba,
      rgbaData.width,
      rgbaData.height,
      { density, alphaThreshold: 16, paddingPx: 2 },
    );

    get().commitOps(
      [
        {
          op: "set_mesh_spec",
          nodeId,
          meshSpec: {
            kind: "custom",
            vertices: res.vertices,
            uvs: res.uvs,
            triangles: res.triangles,
            contourParams: res.contourParams,
          },
        },
      ],
      `已生成轮廓优化网格（${res.vertexCount} 顶点 / ${res.triangleCount} 三角面）`,
    );
  },
}));
