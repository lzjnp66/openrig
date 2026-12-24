import { beforeEach, describe, expect, it } from "vitest";
import { evaluateKeyforms, RigRuntime } from "@openrig/core";
import { getBuiltinModifierPlugins } from "@openrig/modifiers";
import { OpenRigProject, SCHEMA_VERSION, Vec2, WarpDeformerNode } from "@openrig/spec";
import { useEditorStore } from "../src/store/editorStore.js";

const fakeEncoder = (_rgba: Uint8ClampedArray, w: number, h: number) =>
  `data:image/png;base64,FAKE_${w}x${h}`;

function resetStore() {
  useEditorStore.setState({
    project: null,
    assetUrls: {},
    validation: { ok: true, errors: [], warnings: [] },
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
    statusMessage: "",
    undoStack: [],
    redoStack: [],
    activeTransactionKey: null,
  });
}

describe("@openrig/editor store v0.2", () => {
  beforeEach(() => {
    resetStore();
  });

  it("loads 13-layer rigged demo portrait in Node via injected encoder", async () => {
    await useEditorStore.getState().loadDemoProject(fakeEncoder);
    const st = useEditorStore.getState();

    expect(st.project).not.toBeNull();
    expect(st.project?.schemaVersion).toBe(SCHEMA_VERSION);
    expect(st.project?.nodes.length).toBe(13);
    expect(st.project?.glue).toEqual([]);
    expect(st.project?.modifiers.some((m) => m.type === "lip_sync")).toBe(true);
    expect(st.project?.presets.smile).toBeDefined();
    expect(Object.keys(st.assetUrls).length).toBe(13);
    expect(st.assetUrls.head).toMatch(/^data:image\/png;base64,FAKE_/);
    expect(st.validation.ok).toBe(true);
    expect(st.validation.errors).toEqual([]);
  });

  it("disables mouseTracking alongside autoAnimate when setParamOverride is called", async () => {
    await useEditorStore.getState().loadDemoProject(fakeEncoder);
    expect(useEditorStore.getState().mouseTracking).toBe(true);
    expect(useEditorStore.getState().autoAnimate).toBe(true);

    useEditorStore.getState().setParamOverride("ParamAngleX", 18);
    const st = useEditorStore.getState();
    expect(st.mouseTracking).toBe(false);
    expect(st.autoAnimate).toBe(false);
    expect(st.activePose).toBe("custom");
    expect(st.paramOverrides.ParamAngleX).toBe(18);
  });

  it("groups continuous drag commitOps with matching transactionKey into one undo step", async () => {
    await useEditorStore.getState().loadDemoProject(fakeEncoder);
    const origPivot = [...(useEditorStore.getState().project!.nodes[0] as { pivot: Vec2 }).pivot];

    for (let i = 1; i <= 10; i++) {
      useEditorStore
        .getState()
        .commitOps(
          [{ op: "set_pivot", nodeId: "bg_halo", pivot: [0.1 * i, 0.5] }],
          "drag pivot",
          "pivot_drag_1",
        );
    }

    expect(useEditorStore.getState().undoStack.length).toBe(1);
    expect((useEditorStore.getState().project!.nodes[0] as { pivot: Vec2 }).pivot[0]).toBeCloseTo(1, 5);

    useEditorStore.getState().endTransaction();
    useEditorStore
      .getState()
      .commitOps([{ op: "set_pivot", nodeId: "bg_halo", pivot: [0.25, 0.25] }], "second drag", "pivot_drag_1");
    expect(useEditorStore.getState().undoStack.length).toBe(2);

    // Undo second drag -> returns to [1, 0.5]
    useEditorStore.getState().undo();
    expect((useEditorStore.getState().project!.nodes[0] as { pivot: Vec2 }).pivot[0]).toBeCloseTo(1, 5);

    // Undo entire 10-step first drag in 1 step -> returns to original pivot
    useEditorStore.getState().undo();
    expect((useEditorStore.getState().project!.nodes[0] as { pivot: Vec2 }).pivot).toEqual(origPivot);

    // Redo restores [1, 0.5]
    useEditorStore.getState().redo();
    expect((useEditorStore.getState().project!.nodes[0] as { pivot: Vec2 }).pivot[0]).toBeCloseTo(1, 5);
  });

  it("keeps bake undoable and redoable via snapshot history without wiping prior undo", async () => {
    await useEditorStore.getState().loadDemoProject(fakeEncoder);
    useEditorStore.getState().commitOps([{ op: "set_opacity", nodeId: "head", opacity: 0.9 }], "dim head");
    expect(useEditorStore.getState().undoStack.length).toBe(1);

    const beforeModCount = useEditorStore.getState().project!.modifiers.length;
    useEditorStore.getState().bake("mod_breath");

    const afterBake = useEditorStore.getState();
    expect(afterBake.mode).toBe("advanced");
    expect(afterBake.undoStack.length).toBe(2);
    expect(afterBake.project!.modifiers.length).toBe(beforeModCount - 1);
    expect(afterBake.project!.modifiers.some((m) => m.id === "mod_breath")).toBe(false);
    expect(afterBake.project!.keyforms.length).toBeGreaterThan(0);
    expect(afterBake.validation.ok).toBe(true);

    // Undo bake -> restores mod_breath and clears baked keyforms
    useEditorStore.getState().undo();
    const afterUndo = useEditorStore.getState();
    expect(afterUndo.project!.modifiers.length).toBe(beforeModCount);
    expect(afterUndo.project!.modifiers.some((m) => m.id === "mod_breath")).toBe(true);
    expect(afterUndo.project!.keyforms.length).toBe(0);

    // Redo bake -> re-applies baked state
    useEditorStore.getState().redo();
    const afterRedo = useEditorStore.getState();
    expect(afterRedo.project!.modifiers.some((m) => m.id === "mod_breath")).toBe(false);
    expect(afterRedo.project!.keyforms.length).toBeGreaterThan(0);

    // Attempting to bake a disabled modifier throws
    useEditorStore.getState().commitOps([
      {
        op: "upsert_modifier",
        modifier: {
          ...afterRedo.project!.modifiers.find((m) => m.id === "mod_blink")!,
          enabled: false,
        },
      },
    ]);
    expect(() => useEditorStore.getState().bake("mod_blink")).toThrow(/disabled/i);
  });

  it("handles context-aware updateWarpControlPoint at rest (with parent inverse) and when posed", async () => {
    await useEditorStore.getState().loadDemoProject(fakeEncoder);
    const st = useEditorStore.getState();

    // Create a rotation_deformer rotated by 90 deg at [200, 200], and a warp_deformer child
    const rotId = "rot_parent";
    const warpId = "warp_child";
    st.commitOps([
      {
        op: "upsert_node",
        node: {
          id: rotId,
          type: "rotation_deformer",
          name: "RotParent",
          parentId: null,
          position: [200, 200],
          rotation: 90,
          scale: [1, 1],
        },
      },
      {
        op: "upsert_node",
        node: {
          id: warpId,
          type: "warp_deformer",
          name: "WarpChild",
          parentId: rotId,
          bounds: { x: 150, y: 150, width: 100, height: 100 },
          cols: 2,
          rows: 2,
          interpolation: "bilinear",
          controlPoints: [
            [150, 150],
            [250, 150],
            [150, 250],
            [250, 250],
          ],
        },
      },
    ]);

    // 1. At rest: parent rotated +90deg around (200, 200).
    // Local point (250, 200) rotates to canvas (200, 250).
    // Dragging index 1 to canvas (200, 250) should invert to local (250, 200)!
    useEditorStore.getState().updateWarpControlPoint(warpId, 1, [200, 250], "warp_rest_tx");
    let warpNode = useEditorStore
      .getState()
      .project!.nodes.find((n) => n.id === warpId) as WarpDeformerNode;
    expect(warpNode.controlPoints[1][0]).toBeCloseTo(250, 1);
    expect(warpNode.controlPoints[1][1]).toBeCloseTo(200, 1);
    expect(useEditorStore.getState().project!.keyforms.length).toBe(0);
    useEditorStore.getState().endTransaction();

    // 2. When posed (ParamAngleX = 30):
    // Dragging index 0 to canvas (200, 150) -> inverse of +90deg around (200,200) is local (150, 200).
    // Rest controlPoints[0] is (150, 150), so delta should be [0, 50]!
    useEditorStore.getState().setParamOverride("ParamAngleX", 30);
    useEditorStore.getState().updateWarpControlPoint(warpId, 0, [200, 150], "warp_pose_tx");
    useEditorStore.getState().updateWarpControlPoint(warpId, 0, [200, 160], "warp_pose_tx");
    useEditorStore.getState().endTransaction();

    warpNode = useEditorStore
      .getState()
      .project!.nodes.find((n) => n.id === warpId) as WarpDeformerNode;
    // Rest controlPoints[0] remains untouched
    expect(warpNode.controlPoints[0]).toEqual([150, 150]);

    const warpKfs = useEditorStore
      .getState()
      .project!.keyforms.filter((k) => k.targetId === warpId && k.property === "warp_deltas");
    expect(warpKfs.length).toBe(2); // auto-seeded rest [0] + posed [30]
    const restKf = warpKfs.find((k) => k.coords.ParamAngleX === 0);
    const posedKf = warpKfs.find((k) => k.coords.ParamAngleX === 30);
    expect(restKf).toBeDefined();
    expect(restKf!.value).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
    expect(posedKf).toBeDefined();
    // Canvas (200, 160) -> inverse +90deg around (200,200) -> local (160, 200), minus rest (150, 150) = [10, 50]
    expect((posedKf!.value as Vec2[])[0][0]).toBeCloseTo(10, 1);
    expect((posedKf!.value as Vec2[])[0][1]).toBeCloseTo(50, 1);

    // 3. Multi-axis normalization: pose ParamAngleY = 15 as well, drag index 2
    useEditorStore.getState().setParamOverride("ParamAngleY", 15);
    useEditorStore.getState().updateWarpControlPoint(warpId, 2, [150, 250], "warp_pose_2d");
    useEditorStore.getState().endTransaction();

    const warps2D = useEditorStore
      .getState()
      .project!.keyforms.filter((k) => k.targetId === warpId && k.property === "warp_deltas");
    expect(warps2D.length).toBe(3);
    for (const kf of warps2D) {
      expect(Object.keys(kf.coords).sort()).toEqual(["ParamAngleX", "ParamAngleY"]);
    }
    // Evaluating keyforms at (30, 0) still recovers delta [10, 50] without double-counting
    const evalAt30_0 = evaluateKeyforms(warps2D, { ParamAngleX: 30, ParamAngleY: 0 });
    const dAt30 = evalAt30_0.get(warpId)?.warp_deltas as Vec2[];
    expect(dAt30[0][0]).toBeCloseTo(10, 1);
    expect(dAt30[0][1]).toBeCloseTo(50, 1);

    // 1 undo step reverts the entire warp_pose_2d drag
    useEditorStore.getState().undo();
    const afterUndo2D = useEditorStore
      .getState()
      .project!.keyforms.filter((k) => k.targetId === warpId && k.property === "warp_deltas");
    expect(afterUndo2D.length).toBe(2);
  });

  it("supports deformer/node/parameter/modifier/preset/glue/contour CRUD and live validation", async () => {
    await useEditorStore.getState().loadDemoProject(fakeEncoder);

    // Create deformers wrapping head
    useEditorStore.getState().createDeformer("warp_deformer", "head");
    let st = useEditorStore.getState();
    const warpId = st.selectedNodeId!;
    expect(st.project!.nodes.find((n) => n.id === warpId)?.type).toBe("warp_deformer");
    expect(st.project!.nodes.find((n) => n.id === "head")?.parentId).toBe(warpId);
    expect(st.validation.ok).toBe(true);

    // Reorder meshes
    const beforeEyeOrder = (st.project!.nodes.find((n) => n.id === "eye_white_l") as { drawOrder: number }).drawOrder;
    const beforeEyeROrder = (st.project!.nodes.find((n) => n.id === "eye_white_r") as { drawOrder: number }).drawOrder;
    useEditorStore.getState().reorderNode("eye_white_l", "up");
    st = useEditorStore.getState();
    expect((st.project!.nodes.find((n) => n.id === "eye_white_l") as { drawOrder: number }).drawOrder).toBe(beforeEyeROrder);
    expect((st.project!.nodes.find((n) => n.id === "eye_white_r") as { drawOrder: number }).drawOrder).toBe(beforeEyeOrder);

    // Delete warp deformer reparents head back to null
    useEditorStore.getState().deleteNode(warpId);
    st = useEditorStore.getState();
    expect(st.project!.nodes.some((n) => n.id === warpId)).toBe(false);
    expect(st.project!.nodes.find((n) => n.id === "head")?.parentId).toBeNull();

    // Parameters CRUD
    useEditorStore.getState().addParameter({
      id: "ParamTest",
      name: "测试参数",
      min: 0,
      max: 1,
      default: 0.5,
    });
    expect(useEditorStore.getState().project!.parameters.some((p) => p.id === "ParamTest")).toBe(true);
    useEditorStore.getState().removeParameter("ParamTest");
    expect(useEditorStore.getState().project!.parameters.some((p) => p.id === "ParamTest")).toBe(false);

    // Modifiers CRUD
    const modCountBefore = useEditorStore.getState().project!.modifiers.length;
    useEditorStore.getState().addModifier("lip_sync");
    st = useEditorStore.getState();
    expect(st.project!.modifiers.length).toBe(modCountBefore + 1);
    const addedModId = st.project!.modifiers[st.project!.modifiers.length - 1].id;
    useEditorStore.getState().removeModifier(addedModId);
    expect(useEditorStore.getState().project!.modifiers.length).toBe(modCountBefore);

    // Presets CRUD
    useEditorStore.getState().setParamOverride("ParamAngleX", 22);
    useEditorStore.getState().savePreset("my_custom_pose");
    expect(useEditorStore.getState().project!.presets.my_custom_pose).toEqual({ ParamAngleX: 22 });
    useEditorStore.getState().removePreset("my_custom_pose");
    expect(useEditorStore.getState().project!.presets.my_custom_pose).toBeUndefined();

    // Keyform record + 2D synthesis + delete
    useEditorStore.getState().recordKeyform("head", "position", { ParamAngleX: 30 }, [12, 0]);
    useEditorStore.getState().recordKeyform("head", "position", { ParamAngleY: 30 }, [0, 8]);
    useEditorStore.getState().synthesizeCorners("head", "position", "ParamAngleX", "ParamAngleY");
    const headPosKfs = useEditorStore
      .getState()
      .project!.keyforms.filter((k) => k.targetId === "head" && k.property === "position");
    expect(headPosKfs.length).toBe(4);
    expect(useEditorStore.getState().validation.ok).toBe(true);
    useEditorStore.getState().deleteKeyform(headPosKfs[0].id);
    expect(
      useEditorStore
        .getState()
        .project!.keyforms.filter((k) => k.targetId === "head" && k.property === "position").length,
    ).toBe(3);

    // Glue CRUD
    useEditorStore.getState().createAutoGlue("head", "body", 40, "neck_seam");
    st = useEditorStore.getState();
    expect(st.project!.glue?.length).toBe(1);
    expect(st.validation.ok).toBe(true);
    const glueId = st.project!.glue![0].id;
    useEditorStore.getState().removeGlue(glueId);
    expect(useEditorStore.getState().project!.glue?.length).toBe(0);

    // Contour mesh regeneration with RGBA input
    const w = 16;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 3; y < 13; y++) {
      for (let x = 3; x < 13; x++) {
        rgba[(y * w + x) * 4 + 3] = 255;
      }
    }
    await useEditorStore.getState().regenerateContourMesh("mouth", 4, { rgba, width: w, height: h });
    const mouthNode = useEditorStore.getState().project!.nodes.find((n) => n.id === "mouth");
    expect(mouthNode?.type === "mesh" && mouthNode.meshSpec.kind === "custom").toBe(true);
    expect(useEditorStore.getState().validation.ok).toBe(true);

    // Validation tracks invalid mutations & undo restores valid state
    useEditorStore.getState().commitOps([{ op: "remove_asset", assetId: "mouth" }]);
    expect(useEditorStore.getState().validation.ok).toBe(false);
    expect(useEditorStore.getState().validation.errors.some((e) => e.code === "MISSING_ASSET")).toBe(true);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().validation.ok).toBe(true);
  });

  it("normalizes v0.1 projects in applyExternalProject via migrateProject", () => {
    const v01Project: Omit<OpenRigProject, "glue"> & { schemaVersion: "0.1.0" } = {
      schemaVersion: "0.1.0",
      meta: { name: "Legacy", canvas: { width: 256, height: 256 } },
      assets: {},
      parameters: [],
      nodes: [],
      keyforms: [],
      modifiers: [],
      physics: [],
      presets: {},
    };

    useEditorStore
      .getState()
      .applyExternalProject(v01Project as unknown as OpenRigProject, { a: "/project/a.png" });
    const st = useEditorStore.getState();
    expect(st.project?.schemaVersion).toBe(SCHEMA_VERSION);
    expect(st.project?.glue).toEqual([]);
    expect(st.assetUrls).toEqual({ a: "/project/a.png" });
    expect(st.validation.ok).toBe(true);
  });

  it("defaults webcamTracking and micLipSync to false and toggles cleanly", () => {
    const initial = useEditorStore.getState();
    expect(initial.webcamTracking).toBe(false);
    expect(initial.micLipSync).toBe(false);

    initial.setWebcamTracking(true);
    initial.setMicLipSync(true);
    expect(useEditorStore.getState().webcamTracking).toBe(true);
    expect(useEditorStore.getState().micLipSync).toBe(true);

    initial.setWebcamTracking(false);
    initial.setMicLipSync(false);
    expect(useEditorStore.getState().webcamTracking).toBe(false);
    expect(useEditorStore.getState().micLipSync).toBe(false);
  });

  it("evaluates runtime cleanly after store mutations", async () => {
    await useEditorStore.getState().loadDemoProject(fakeEncoder);
    const rt = new RigRuntime(useEditorStore.getState().project!, getBuiltinModifierPlugins());
    const frame = rt.step(0.016, { ParamMouthOpenY: 1 }, false);
    expect(frame.meshes.length).toBe(13);
  });

  it("supports multi-vertex vertex_deltas drag with auto-seeded rest, transaction undo/redo, and resetSelectedVertexDeltas", async () => {
    await useEditorStore.getState().loadDemoProject(fakeEncoder);
    const store = useEditorStore.getState();

    // Activate vertex edit mode on head (forces advanced + wireframe)
    store.setSelectedNode("head");
    store.setVertexEditMode(true);
    expect(useEditorStore.getState().vertexEditMode).toBe(true);
    expect(useEditorStore.getState().mode).toBe("advanced");
    expect(useEditorStore.getState().showWireframe).toBe(true);

    // Select vertices [0, 4] and pose ParamAngleX = 30
    useEditorStore.getState().setSelectedVertexIndices([4, 0, 4, -1]);
    expect(useEditorStore.getState().selectedVertexIndices).toEqual([0, 4]);
    useEditorStore.getState().setParamOverride("ParamAngleX", 30);

    const projectBefore = useEditorStore.getState().project!;
    const rtBefore = new RigRuntime(projectBefore, getBuiltinModifierPlugins());
    const frameBefore = rtBefore.step(0, { ParamAngleX: 30 }, false);
    const headBefore = frameBefore.meshes.find((m) => m.nodeId === "head")!;
    const v0Start: Vec2 = [headBefore.vertices[0], headBefore.vertices[1]];
    const v4Start: Vec2 = [headBefore.vertices[4 * 2], headBefore.vertices[4 * 2 + 1]];

    const undoCountBefore = useEditorStore.getState().undoStack.length;

    // Continuous drag across 2 steps with identical transactionKey
    useEditorStore.getState().updateMeshVertexDeltas(
      "head",
      [
        { index: 0, canvasPt: [v0Start[0] + 6, v0Start[1] - 4] },
        { index: 4, canvasPt: [v4Start[0] + 6, v4Start[1] - 4] },
      ],
      "vtx_tx_1",
    );
    useEditorStore.getState().updateMeshVertexDeltas(
      "head",
      [
        { index: 0, canvasPt: [v0Start[0] + 12, v0Start[1] - 8] },
        { index: 4, canvasPt: [v4Start[0] + 12, v4Start[1] - 8] },
      ],
      "vtx_tx_1",
    );
    useEditorStore.getState().endTransaction();

    const afterDrag = useEditorStore.getState();
    expect(afterDrag.undoStack.length).toBe(undoCountBefore + 1);
    expect(afterDrag.validation.ok).toBe(true);

    const vds = afterDrag.project!.keyforms.filter(
      (k) => k.targetId === "head" && k.property === "vertex_deltas",
    );
    expect(vds.length).toBe(2); // auto-seeded rest + posed ParamAngleX=30
    const restKf = vds.find((k) => k.coords.ParamAngleX === 0)!;
    const posedKf = vds.find((k) => k.coords.ParamAngleX === 30)!;
    expect(restKf).toBeDefined();
    expect((restKf.value as Vec2[])[0]).toEqual([0, 0]);
    expect(posedKf).toBeDefined();
    expect((posedKf.value as Vec2[])[1]).toEqual([0, 0]);

    // Forward round-trip through RigRuntime (including mod_head_parallax translation & roll) matches cursor target
    const rtAfter = new RigRuntime(afterDrag.project!, getBuiltinModifierPlugins());
    const headAfter = rtAfter.step(0, { ParamAngleX: 30 }, false).meshes.find((m) => m.nodeId === "head")!;
    expect(headAfter.vertices[0]).toBeCloseTo(v0Start[0] + 12, 1);
    expect(headAfter.vertices[1]).toBeCloseTo(v0Start[1] - 8, 1);
    expect(headAfter.vertices[4 * 2]).toBeCloseTo(v4Start[0] + 12, 1);
    expect(headAfter.vertices[4 * 2 + 1]).toBeCloseTo(v4Start[1] - 8, 1);

    const savedV0 = [...(posedKf.value as Vec2[])[0]] as Vec2;
    const savedV4 = [...(posedKf.value as Vec2[])[4]] as Vec2;
    expect(Math.hypot(savedV0[0], savedV0[1])).toBeGreaterThan(10);

    // Reset only vertex 0 (keep vertex 4 intact)
    useEditorStore.getState().resetSelectedVertexDeltas("head", [0]);
    const afterReset = useEditorStore
      .getState()
      .project!.keyforms.find((k) => k.id === posedKf.id)!;
    expect((afterReset.value as Vec2[])[0]).toEqual([0, 0]);
    expect((afterReset.value as Vec2[])[4]).toEqual(savedV4);

    // Undo reset -> vertex 0 restored
    useEditorStore.getState().undo();
    const afterUndoReset = useEditorStore
      .getState()
      .project!.keyforms.find((k) => k.id === posedKf.id)!;
    expect((afterUndoReset.value as Vec2[])[0]).toEqual(savedV0);

    // Single undo reverts entire drag including auto-seeded rest keyform
    useEditorStore.getState().undo();
    expect(
      useEditorStore
        .getState()
        .project!.keyforms.filter((k) => k.targetId === "head" && k.property === "vertex_deltas"),
    ).toHaveLength(0);

    // Redo restores both keyforms
    useEditorStore.getState().redo();
    expect(
      useEditorStore
        .getState()
        .project!.keyforms.filter((k) => k.targetId === "head" && k.property === "vertex_deltas"),
    ).toHaveLength(2);

    // Exiting vertex edit mode clears selection; switching node also clears selection
    useEditorStore.getState().setSelectedNode("body");
    expect(useEditorStore.getState().selectedVertexIndices).toEqual([]);
    useEditorStore.getState().setMode("beginner");
    expect(useEditorStore.getState().vertexEditMode).toBe(false);
  });

  it("syncs node multiplyColor/screenColor tints into RigRuntime with merged transaction undo/redo", async () => {
    await useEditorStore.getState().loadDemoProject(fakeEncoder);

    useEditorStore
      .getState()
      .setNodeTint("head", { multiplyColor: [0.9, 0.85, 0.95, 1] }, "tint_mul_head");
    useEditorStore
      .getState()
      .setNodeTint("head", { multiplyColor: [0.8, 0.7, 0.9, 1] }, "tint_mul_head");
    useEditorStore.getState().endTransaction();

    expect(useEditorStore.getState().undoStack.length).toBe(1);
    expect(useEditorStore.getState().validation.ok).toBe(true);

    useEditorStore
      .getState()
      .setNodeTint("head", { screenColor: [0.35, 0.1, 0.12, 0] }, "tint_scr_head");
    useEditorStore.getState().endTransaction();
    expect(useEditorStore.getState().undoStack.length).toBe(2);

    const rt = new RigRuntime(useEditorStore.getState().project!, getBuiltinModifierPlugins());
    const headMesh = rt.step(0, {}, false).meshes.find((m) => m.nodeId === "head")!;
    expect(headMesh.multiplyColor).toEqual([0.8, 0.7, 0.9, 1]);
    expect(headMesh.screenColor).toEqual([0.35, 0.1, 0.12, 0]);

    // Reset multiplyColor to null (removes optional field)
    useEditorStore.getState().setNodeTint("head", { multiplyColor: null });
    const headNodeAfterClear = useEditorStore
      .getState()
      .project!.nodes.find((n) => n.id === "head") as { multiplyColor?: number[]; screenColor?: number[] };
    expect(headNodeAfterClear.multiplyColor).toBeUndefined();
    expect(headNodeAfterClear.screenColor).toEqual([0.35, 0.1, 0.12, 0]);

    // Undo clear -> multiplyColor restored
    useEditorStore.getState().undo();
    const headNodeRestored = useEditorStore
      .getState()
      .project!.nodes.find((n) => n.id === "head") as { multiplyColor?: number[] };
    expect(headNodeRestored.multiplyColor).toEqual([0.8, 0.7, 0.9, 1]);

    // Undo screenColor -> screenColor removed
    useEditorStore.getState().undo();
    const headNodeNoScr = useEditorStore
      .getState()
      .project!.nodes.find((n) => n.id === "head") as { screenColor?: number[] };
    expect(headNodeNoScr.screenColor).toBeUndefined();

    // Redo screenColor
    useEditorStore.getState().redo();
    const headNodeRedone = useEditorStore
      .getState()
      .project!.nodes.find((n) => n.id === "head") as { screenColor?: number[] };
    expect(headNodeRedone.screenColor).toEqual([0.35, 0.1, 0.12, 0]);
  });

  it("edits keyform curves and tint values with transaction undo/redo", async () => {
    await useEditorStore.getState().loadDemoProject(fakeEncoder);

    useEditorStore
      .getState()
      .recordKeyform("head", "screenColor", { ParamAngleX: 30 }, [0.2, 0.05, 0.05, 0]);
    const kfId = useEditorStore
      .getState()
      .project!.keyforms.find((k) => k.targetId === "head" && k.property === "screenColor")!.id;
    expect(useEditorStore.getState().undoStack.length).toBe(1);

    // Preset curve
    useEditorStore.getState().updateKeyformCurve(kfId, "ease_in_out");
    expect(useEditorStore.getState().project!.keyforms.find((k) => k.id === kfId)!.curve).toBe(
      "ease_in_out",
    );
    expect(useEditorStore.getState().undoStack.length).toBe(2);

    // Continuous custom bezier drags merged into 1 undo step
    useEditorStore
      .getState()
      .updateKeyformCurve(kfId, [0.2, 0.1, 0.8, 0.9], `curve_${kfId}`);
    useEditorStore
      .getState()
      .updateKeyformCurve(kfId, [0.34, 1.32, 0.64, 1], `curve_${kfId}`);
    useEditorStore.getState().endTransaction();
    expect(useEditorStore.getState().undoStack.length).toBe(3);
    expect(useEditorStore.getState().project!.keyforms.find((k) => k.id === kfId)!.curve).toEqual([
      0.34, 1.32, 0.64, 1,
    ]);

    // Continuous tint keyform value edits merged into 1 undo step
    useEditorStore
      .getState()
      .updateKeyformValue(kfId, [0.3, 0.1, 0.1, 0], `kf_val_${kfId}`);
    useEditorStore
      .getState()
      .updateKeyformValue(kfId, [0.45, 0.12, 0.12, 0], `kf_val_${kfId}`);
    useEditorStore.getState().endTransaction();
    expect(useEditorStore.getState().undoStack.length).toBe(4);
    expect(useEditorStore.getState().validation.ok).toBe(true);
    expect(useEditorStore.getState().project!.keyforms.find((k) => k.id === kfId)!.value).toEqual([
      0.45, 0.12, 0.12, 0,
    ]);

    // Clear curve
    useEditorStore.getState().updateKeyformCurve(kfId, undefined);
    expect(
      useEditorStore.getState().project!.keyforms.find((k) => k.id === kfId)!.curve,
    ).toBeUndefined();

    // Undo clear -> bezier back; undo bezier -> ease_in_out after undoing value edit
    useEditorStore.getState().undo(); // restores value edit state with bezier curve
    useEditorStore.getState().undo(); // reverts merged value edit -> [0.2, 0.05, 0.05, 0]
    expect(useEditorStore.getState().project!.keyforms.find((k) => k.id === kfId)!.value).toEqual([
      0.2, 0.05, 0.05, 0,
    ]);
    useEditorStore.getState().undo(); // reverts merged bezier drag -> ease_in_out
    expect(useEditorStore.getState().project!.keyforms.find((k) => k.id === kfId)!.curve).toBe(
      "ease_in_out",
    );
  });
});
