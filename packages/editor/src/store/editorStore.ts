import { create } from "zustand";
import { bakeModifier } from "@openrig/modifiers";
import { OpenRigProject, SceneOp, applyOperations } from "@openrig/spec";

export type EditorMode = "beginner" | "advanced";

interface EditorState {
  project: OpenRigProject | null;
  assetUrls: Record<string, string>;
  selectedNodeId: string | null;
  mode: EditorMode;
  activePose: string;
  autoAnimate: boolean;
  mouseTracking: boolean;
  showWireframe: boolean;
  paramOverrides: Record<string, number>;
  liveSyncConnected: boolean;
  statusMessage: string;
  undoStack: SceneOp[][];
  redoStack: SceneOp[][];

  setProject: (project: OpenRigProject, assetUrls: Record<string, string>, syncStatus?: string) => void;
  applyExternalProject: (project: OpenRigProject) => void;
  setSelectedNode: (id: string | null) => void;
  setMode: (mode: EditorMode) => void;
  setPose: (pose: string) => void;
  setAutoAnimate: (on: boolean) => void;
  setMouseTracking: (on: boolean) => void;
  setShowWireframe: (on: boolean) => void;
  setParamOverride: (paramId: string, value: number) => void;
  resetParamOverrides: () => void;
  setLiveSyncConnected: (connected: boolean) => void;
  setStatusMessage: (msg: string) => void;

  commitOps: (ops: SceneOp[], label?: string) => void;
  bake: (modifierId: string) => void;
  undo: () => void;
  redo: () => void;
}

let saveTimer: number | undefined;
function persistToStudioIfConnected(project: OpenRigProject, connected: boolean): void {
  if (!connected) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    fetch("/api/project", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(project),
    }).catch(() => {});
  }, 150);
}

export const useEditorStore = create<EditorState>((set, get) => ({
  project: null,
  assetUrls: {},
  selectedNodeId: null,
  mode: "beginner",
  activePose: "idle",
  autoAnimate: true,
  mouseTracking: true,
  showWireframe: false,
  paramOverrides: {},
  liveSyncConnected: false,
  statusMessage: "正在加载工程…",
  undoStack: [],
  redoStack: [],

  setProject: (project, assetUrls, syncStatus) =>
    set({
      project,
      assetUrls,
      selectedNodeId: project.nodes[0]?.id ?? null,
      undoStack: [],
      redoStack: [],
      paramOverrides: {},
      statusMessage: syncStatus ?? `已载入：${project.meta.name}`,
    }),

  applyExternalProject: (project) =>
    set((state) => ({
      project,
      selectedNodeId:
        state.selectedNodeId && project.nodes.some((n) => n.id === state.selectedNodeId)
          ? state.selectedNodeId
          : (project.nodes[0]?.id ?? null),
      statusMessage: "已通过 Agent / CLI 实时热更新",
    })),

  setSelectedNode: (selectedNodeId) => set({ selectedNodeId }),
  setMode: (mode) => set({ mode, showWireframe: mode === "advanced" ? get().showWireframe : false }),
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
  setShowWireframe: (showWireframe) => set({ showWireframe }),
  setParamOverride: (paramId, value) =>
    set((s) => ({
      activePose: "custom",
      autoAnimate: false,
      paramOverrides: { ...s.paramOverrides, [paramId]: value },
    })),
  resetParamOverrides: () => set({ activePose: "idle", autoAnimate: true, mouseTracking: true, paramOverrides: {} }),
  setLiveSyncConnected: (liveSyncConnected) => set({ liveSyncConnected }),
  setStatusMessage: (statusMessage) => set({ statusMessage }),

  commitOps: (ops, label) => {
    const { project, undoStack, liveSyncConnected } = get();
    if (!project || ops.length === 0) return;
    const { project: next, inverseOps } = applyOperations(project, ops);
    set({
      project: next,
      undoStack: [...undoStack.slice(-79), inverseOps],
      redoStack: [],
      statusMessage: label ?? `已应用 ${ops.length} 项修改`,
    });
    persistToStudioIfConnected(next, liveSyncConnected);
  },

  bake: (modifierId) => {
    const { project, liveSyncConnected } = get();
    if (!project) return;
    const next = bakeModifier(project, modifierId);
    set({
      project: next,
      undoStack: [],
      redoStack: [],
      mode: "advanced",
      statusMessage: `已展开修改器 ${modifierId} 为原生变形器与关键形`,
    });
    persistToStudioIfConnected(next, liveSyncConnected);
  },

  undo: () => {
    const { project, undoStack, redoStack, liveSyncConnected } = get();
    if (!project || undoStack.length === 0) return;
    const inverseOps = undoStack[undoStack.length - 1];
    const { project: prev, inverseOps: redoOps } = applyOperations(project, inverseOps);
    set({
      project: prev,
      undoStack: undoStack.slice(0, -1),
      redoStack: [...redoStack, redoOps],
      statusMessage: "已撤销",
    });
    persistToStudioIfConnected(prev, liveSyncConnected);
  },

  redo: () => {
    const { project, undoStack, redoStack, liveSyncConnected } = get();
    if (!project || redoStack.length === 0) return;
    const redoOps = redoStack[redoStack.length - 1];
    const { project: next, inverseOps } = applyOperations(project, redoOps);
    set({
      project: next,
      undoStack: [...undoStack, inverseOps],
      redoStack: redoStack.slice(0, -1),
      statusMessage: "已重做",
    });
    persistToStudioIfConnected(next, liveSyncConnected);
  },
}));
