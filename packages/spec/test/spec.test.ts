import { describe, expect, it } from "vitest";
import {
  OpenRigProject,
  SCHEMA_VERSION,
  applyOperations,
  getSpecSummary,
  migrateProject,
  validateProject,
} from "../src/index.js";

function makeBaseProject(): OpenRigProject {
  return {
    schemaVersion: SCHEMA_VERSION,
    meta: { name: "TestRig", canvas: { width: 512, height: 512 } },
    assets: {
      head: { path: "assets/layers/head.png", width: 200, height: 200 },
      pupil: { path: "assets/layers/pupil.png", width: 40, height: 40 },
    },
    parameters: [
      { id: "ParamAngleX", name: "Angle X", min: -30, max: 30, default: 0 },
    ],
    nodes: [
      {
        id: "head",
        type: "mesh",
        name: "Head",
        parentId: null,
        assetId: "head",
        semanticRole: "head",
        position: [156, 156],
        pivot: [0.5, 0.5],
        rotation: 0,
        scale: [1, 1],
        zDepth: 0,
        drawOrder: 10,
        opacity: 1,
        visible: true,
        blendMode: "normal",
        meshSpec: { kind: "grid", cols: 2, rows: 2 },
      },
      {
        id: "pupil",
        type: "mesh",
        name: "Pupil",
        parentId: "head",
        assetId: "pupil",
        semanticRole: "pupil_l",
        position: [200, 220],
        pivot: [0.5, 0.5],
        rotation: 0,
        scale: [1, 1],
        zDepth: 0.4,
        drawOrder: 20,
        opacity: 1,
        visible: true,
        blendMode: "normal",
        clipTo: { targetIds: ["head"] },
        meshSpec: { kind: "grid", cols: 1, rows: 1 },
      },
    ],
    keyforms: [],
    modifiers: [],
    physics: [],
    glue: [],
    presets: {},
  };
}

describe("@openrig/spec", () => {
  it("validates a healthy project", () => {
    const res = validateProject(makeBaseProject());
    expect(res.ok).toBe(true);
    expect(res.errors).toHaveLength(0);
  });

  it("applies SceneOps and round-trips cleanly via inverseOps", () => {
    const base = makeBaseProject();
    const { project, inverseOps } = applyOperations(base, [
      { op: "set_z_depth", nodeId: "pupil", zDepth: 0.9 },
      { op: "set_pivot", nodeId: "head", pivot: [0.5, 0.8] },
      {
        op: "upsert_modifier",
        modifier: {
          id: "mod_breath",
          type: "breath",
          enabled: true,
          bodyIds: [],
          headIds: ["head"],
          amplitudeY: 5,
          scaleAmp: 0.01,
          periodSec: 3.5,
        },
      },
      { op: "save_preset", name: "look_right", values: { ParamAngleX: 25 } },
    ]);

    expect((project.nodes[1] as { zDepth: number }).zDepth).toBe(0.9);
    expect((project.nodes[0] as { pivot: [number, number] }).pivot).toEqual([0.5, 0.8]);
    expect(project.modifiers).toHaveLength(1);
    expect(project.presets.look_right).toEqual({ ParamAngleX: 25 });

    const undone = applyOperations(project, inverseOps);
    expect(undone.project).toEqual(base);
  });

  it("detects parent cycles and dangling clip targets", () => {
    const broken = makeBaseProject();
    broken.nodes[0].parentId = "pupil";
    if (broken.nodes[1].type === "mesh") {
      broken.nodes[1].clipTo = { targetIds: ["nonexistent"] };
    }
    const res = validateProject(broken);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.code === "PARENT_CYCLE")).toBe(true);
    expect(res.errors.some((e) => e.code === "MISSING_CLIP_TARGET")).toBe(true);
  });

  it("rejects mismatched warp control points count", () => {
    const bad = makeBaseProject();
    bad.nodes.push({
      id: "warp1",
      type: "warp_deformer",
      name: "Warp 1",
      parentId: null,
      bounds: { x: 0, y: 0, width: 100, height: 100 },
      cols: 3,
      rows: 3,
      interpolation: "bilinear",
      controlPoints: [
        [0, 0],
        [50, 0],
      ],
    });
    const res = validateProject(bad);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.code === "WARP_CONTROL_COUNT_MISMATCH")).toBe(true);
  });

  it("exposes v0.4 spec summary and migrates v0.1, v0.2, and v0.3 projects losslessly", () => {
    const summary = getSpecSummary();
    expect(summary.schemaVersion).toBe(SCHEMA_VERSION);
    expect(summary.schemaVersion).toBe("0.4.0");
    expect(summary.keyformProperties).toContain("vertex_deltas");
    expect(summary.keyformProperties).toContain("drawOrder");
    expect(summary.keyformProperties).toContain("multiplyColor");
    expect(summary.keyformProperties).toContain("screenColor");
    expect(summary.keyformCurves).toContain("cubic_bezier");
    expect(summary.supportsGlue).toBe(true);
    expect(summary.supportsTint).toBe(true);
    expect(summary.modifierTypes).toContain("lip_sync");

    const v1Project: OpenRigProject = {
      schemaVersion: "0.1.0",
      meta: { name: "LegacyRig", canvas: { width: 512, height: 512 } },
      assets: {
        head: { path: "assets/layers/head.png", width: 200, height: 200 },
      },
      parameters: [{ id: "ParamAngleX", name: "Angle X", min: -30, max: 30, default: 0 }],
      nodes: [
        {
          id: "head",
          type: "mesh",
          name: "Head",
          parentId: null,
          assetId: "head",
          position: [100, 100],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 1,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: {
            kind: "custom",
            vertices: [0, 0, 100, 0, 0, 100],
            uvs: [0, 0, 1, 0, 0, 1],
            triangles: [0, 1, 2],
            contourParams: { density: 8, alphaThreshold: 16, paddingPx: 2 },
          },
        },
      ],
      keyforms: [],
      modifiers: [],
      physics: [],
      presets: {},
    };

    expect(validateProject(v1Project).ok).toBe(true);

    const migrated = migrateProject(v1Project);
    expect(migrated.schemaVersion).toBe("0.4.0");
    expect(migrated.glue).toEqual([]);
    expect(migrated).not.toBe(v1Project);
    expect(v1Project.schemaVersion).toBe("0.1.0");
    expect(v1Project.glue).toBeUndefined();
    expect(validateProject(migrated).ok).toBe(true);

    const v2Project: OpenRigProject = {
      ...makeBaseProject(),
      schemaVersion: "0.2.0",
      keyforms: [
        {
          id: "kf_v2_pos",
          targetId: "head",
          property: "position",
          coords: { ParamAngleX: 30 },
          value: [12, 0],
        },
      ],
      modifiers: [
        {
          id: "mod_breath_v2",
          type: "breath",
          enabled: true,
          bodyIds: [],
          headIds: ["head"],
          amplitudeY: 4,
          scaleAmp: 0.01,
          periodSec: 3.2,
        },
      ],
      glue: [
        {
          id: "glue_v2",
          name: "Head-Pupil",
          enabled: true,
          meshAId: "head",
          meshBId: "pupil",
          bias: 0.5,
          strength: 1,
          pairs: [{ indexA: 0, indexB: 0, weight: 1 }],
        },
      ],
      presets: { look_right: { ParamAngleX: 30 } },
    };
    const migratedV2 = migrateProject(v2Project);
    expect(migratedV2.schemaVersion).toBe("0.4.0");
    expect(migratedV2.keyforms).toEqual(v2Project.keyforms);
    expect(migratedV2.modifiers).toEqual(v2Project.modifiers);
    expect(migratedV2.glue).toEqual(v2Project.glue);
    expect(migratedV2.presets).toEqual(v2Project.presets);
    expect(v2Project.schemaVersion).toBe("0.2.0");
    expect(migratedV2).not.toBe(v2Project);
    expect(validateProject(migratedV2).ok).toBe(true);

    const v3Project: OpenRigProject = {
      ...v2Project,
      schemaVersion: "0.3.0",
      keyforms: [
        {
          id: "kf_v3_do",
          targetId: "head",
          property: "drawOrder",
          coords: { ParamAngleX: 30 },
          value: 5,
          curve: "ease_in_out",
        },
      ],
    };
    const migratedV3 = migrateProject(v3Project);
    expect(migratedV3.schemaVersion).toBe("0.4.0");
    expect(migratedV3.keyforms).toEqual(v3Project.keyforms);
    expect(v3Project.schemaVersion).toBe("0.3.0");
    expect(migratedV3).not.toBe(v3Project);
    expect(validateProject(migratedV3).ok).toBe(true);
  });

  it("round-trips all 8 new v0.2 SceneOps via inverseOps", () => {
    const base = makeBaseProject();
    base.nodes.push({
      id: "warp1",
      type: "warp_deformer",
      name: "Warp 1",
      parentId: null,
      bounds: { x: 0, y: 0, width: 100, height: 100 },
      cols: 2,
      rows: 2,
      interpolation: "bilinear",
      controlPoints: [
        [0, 0],
        [100, 0],
        [0, 100],
        [100, 100],
      ],
    });

    const { project, inverseOps, warnings } = applyOperations(base, [
      {
        op: "update_meta",
        name: "RenamedRig",
        author: "Alice",
        canvas: { width: 1024, height: 1024 },
      },
      { op: "rename_node", nodeId: "head", name: "Head Renamed" },
      { op: "set_blend_mode", nodeId: "pupil", blendMode: "multiply" },
      {
        op: "set_warp_points",
        nodeId: "warp1",
        controlPoints: [
          [5, 5],
          [100, 0],
          [0, 100],
          [95, 95],
        ],
        bounds: { x: 10, y: 10, width: 120, height: 120 },
        interpolation: "bicubic",
      },
      {
        op: "upsert_asset",
        assetId: "mouth",
        asset: { path: "assets/layers/mouth.png", width: 80, height: 40 },
      },
      { op: "remove_asset", assetId: "pupil" },
      {
        op: "upsert_glue",
        glue: {
          id: "glue_1",
          name: "Head-Pupil Seam",
          enabled: true,
          meshAId: "head",
          meshBId: "pupil",
          bias: 0.5,
          strength: 1,
          pairs: [{ indexA: 0, indexB: 0, weight: 1 }],
        },
      },
    ]);

    expect(warnings).toHaveLength(0);
    expect(project.meta).toEqual({
      name: "RenamedRig",
      author: "Alice",
      canvas: { width: 1024, height: 1024 },
    });
    expect(project.nodes[0].name).toBe("Head Renamed");
    expect((project.nodes[1] as { blendMode: string }).blendMode).toBe("multiply");
    expect(project.assets.mouth).toBeDefined();
    expect(project.assets.pupil).toBeUndefined();
    expect(project.glue).toHaveLength(1);

    // Also test remove_glue and update existing glue/asset in second step
    const step2 = applyOperations(project, [
      {
        op: "upsert_glue",
        glue: {
          id: "glue_1",
          name: "Updated Seam",
          enabled: false,
          meshAId: "head",
          meshBId: "pupil",
          bias: 0.25,
          strength: 0.8,
          pairs: [{ indexA: 1, indexB: 1, weight: 0.5 }],
        },
      },
      { op: "remove_glue", glueId: "glue_1" },
    ]);
    expect(step2.project.glue).toEqual([]);

    const undoneStep2 = applyOperations(step2.project, step2.inverseOps);
    expect(undoneStep2.project).toEqual(project);

    const undoneStep1 = applyOperations(undoneStep2.project, inverseOps);
    expect(undoneStep1.project).toEqual(base);
  });

  it("validates keyform types, warp_deltas count, physics, clip cycles, glue, and lip_sync", () => {
    const bad = makeBaseProject();
    bad.nodes.push({
      id: "warp1",
      type: "warp_deformer",
      name: "Warp 1",
      parentId: null,
      bounds: { x: 0, y: 0, width: 100, height: 100 },
      cols: 2,
      rows: 2,
      interpolation: "bilinear",
      controlPoints: [
        [0, 0],
        [100, 0],
        [0, 100],
        [100, 100],
      ],
    });
    if (bad.nodes[0].type === "mesh") {
      bad.nodes[0].clipTo = { targetIds: ["pupil"] };
    }
    bad.keyforms.push(
      {
        id: "kf_bad_type",
        targetId: "head",
        property: "rotation",
        coords: { ParamAngleX: 0 },
        value: [10, 20],
      },
      {
        id: "kf_bad_warp",
        targetId: "warp1",
        property: "warp_deltas",
        coords: { ParamAngleX: 30 },
        value: [[0, 0], [1, 1]],
      },
    );
    bad.physics.push(
      {
        id: "phys1",
        enabled: true,
        inputParamId: "ParamMissingIn",
        outputParamId: "ParamPhysics_Hair",
        stiffness: 20,
        damping: 4,
        gravity: 0,
        windAmplitude: 0.2,
        windFrequency: 0.5,
        scale: 1,
      },
      {
        id: "phys1",
        enabled: true,
        inputParamId: "ParamAngleX",
        outputParamId: "ParamMissingOut",
        stiffness: 20,
        damping: 4,
        gravity: 0,
        windAmplitude: 0.2,
        windFrequency: 0.5,
        scale: 1,
      },
    );
    bad.modifiers.push({
      id: "mod_lip",
      type: "lip_sync",
      enabled: true,
      mouthIds: ["missing_mouth"],
      jawIds: ["missing_jaw"],
      openScaleY: 1.5,
      openOffsetY: 3,
      smileScaleX: 1.1,
      smileOffsetY: -2,
      jawDropPx: 5,
    });
    bad.glue = [
      {
        id: "g1",
        name: "Self Glue",
        enabled: true,
        meshAId: "head",
        meshBId: "head",
        bias: 0.5,
        strength: 1,
        pairs: [{ indexA: 99, indexB: 0, weight: 1 }],
      },
      {
        id: "g1",
        name: "Bad Target Glue",
        enabled: true,
        meshAId: "warp1",
        meshBId: "missing_mesh",
        bias: 0.5,
        strength: 1,
        pairs: [],
      },
    ];

    const res = validateProject(bad);
    expect(res.ok).toBe(false);
    const errorCodes = res.errors.map((e) => e.code);
    const warningCodes = res.warnings.map((w) => w.code);

    expect(errorCodes).toContain("CLIP_CYCLE");
    expect(errorCodes).toContain("KEYFORM_VALUE_TYPE_MISMATCH");
    expect(errorCodes).toContain("WARP_DELTA_COUNT_MISMATCH");
    expect(errorCodes).toContain("DUPLICATE_PHYSICS_ID");
    expect(errorCodes).toContain("MODIFIER_MISSING_TARGET");
    expect(errorCodes).toContain("DUPLICATE_GLUE_ID");
    expect(errorCodes).toContain("GLUE_SELF");
    expect(errorCodes).toContain("GLUE_INVALID_TARGET");
    expect(errorCodes).toContain("GLUE_VERTEX_OUT_OF_RANGE");

    expect(warningCodes).toContain("PHYSICS_UNKNOWN_PARAM");
    // ParamPhysics_Hair should not trigger a warning
    expect(
      res.warnings.some(
        (w) => w.code === "PHYSICS_UNKNOWN_PARAM" && w.message.includes("ParamPhysics_Hair"),
      ),
    ).toBe(false);
  });

  it("validates and round-trips M3 vertex_deltas, drawOrder, and curve metadata", () => {
    const base = makeBaseProject();
    base.nodes.push(
      {
        id: "custom_tri",
        type: "mesh",
        name: "Custom Tri",
        parentId: null,
        assetId: "head",
        position: [0, 0],
        pivot: [0.5, 0.5],
        rotation: 0,
        scale: [1, 1],
        zDepth: 0,
        drawOrder: 30,
        opacity: 1,
        visible: true,
        blendMode: "normal",
        meshSpec: {
          kind: "custom",
          vertices: [0, 0, 50, 0, 0, 50],
          uvs: [0, 0, 1, 0, 0, 1],
          triangles: [0, 1, 2],
        },
      },
      {
        id: "warp_m3",
        type: "warp_deformer",
        name: "Warp M3",
        parentId: null,
        bounds: { x: 0, y: 0, width: 100, height: 100 },
        cols: 2,
        rows: 2,
        interpolation: "bilinear",
        controlPoints: [
          [0, 0],
          [100, 0],
          [0, 100],
          [100, 100],
        ],
      },
    );

    const gridDeltas = Array.from({ length: 9 }, (_, i): [number, number] => [i, -i]);
    const customDeltas: [number, number][] = [
      [1, 0],
      [0, 2],
      [-1, -1],
    ];

    const { project, inverseOps } = applyOperations(base, [
      {
        op: "set_keyform",
        keyform: {
          id: "kf_vd_grid",
          targetId: "head",
          property: "vertex_deltas",
          coords: { ParamAngleX: 30 },
          value: gridDeltas,
          curve: "ease_in_out",
        },
      },
      {
        op: "set_keyform",
        keyform: {
          id: "kf_vd_custom",
          targetId: "custom_tri",
          property: "vertex_deltas",
          coords: { ParamAngleX: 30 },
          value: customDeltas,
          curve: [0.25, 0.1, 0.25, 1],
        },
      },
      {
        op: "set_keyform",
        keyform: {
          id: "kf_draw_order",
          targetId: "pupil",
          property: "drawOrder",
          coords: { ParamAngleX: 30 },
          value: -15,
          curve: "step",
        },
      },
    ]);

    expect(validateProject(project).ok).toBe(true);
    const undone = applyOperations(project, inverseOps);
    expect(undone.project).toEqual(base);

    // Mismatched vertex count, invalid non-mesh targets, non-finite & type mismatch drawOrder
    const bad = structuredClone(base);
    bad.keyforms.push(
      {
        id: "kf_vd_mismatch",
        targetId: "head",
        property: "vertex_deltas",
        coords: { ParamAngleX: 30 },
        value: [[0, 0], [1, 1]],
      },
      {
        id: "kf_vd_bad_target",
        targetId: "warp_m3",
        property: "vertex_deltas",
        coords: { ParamAngleX: 30 },
        value: [[0, 0], [0, 0], [0, 0], [0, 0]],
      },
      {
        id: "kf_do_bad_target",
        targetId: "warp_m3",
        property: "drawOrder",
        coords: { ParamAngleX: 30 },
        value: 5,
      },
      {
        id: "kf_do_non_finite",
        targetId: "head",
        property: "drawOrder",
        coords: { ParamAngleX: 30 },
        value: Infinity,
      },
      {
        id: "kf_do_bad_type",
        targetId: "head",
        property: "drawOrder",
        coords: { ParamAngleX: 30 },
        value: [1, 2],
      },
    );
    const badRes = validateProject(bad);
    expect(badRes.ok).toBe(false);
    const badCodes = badRes.errors.map((e) => e.code);
    expect(badCodes).toContain("VERTEX_DELTA_COUNT_MISMATCH");
    expect(badCodes).toContain("KEYFORM_INVALID_TARGET");
    expect(badCodes).toContain("KEYFORM_VALUE_NON_FINITE");
    expect(badCodes).toContain("KEYFORM_VALUE_TYPE_MISMATCH");

    // Verify both vertex_deltas and drawOrder emit KEYFORM_INVALID_TARGET on non-mesh node
    expect(
      badRes.errors.filter((e) => e.code === "KEYFORM_INVALID_TARGET").map((e) => e.targetId).sort(),
    ).toEqual(["kf_do_bad_target", "kf_vd_bad_target"]);

    // -Infinity also caught as non-finite
    const negInf = structuredClone(base);
    negInf.keyforms.push({
      id: "kf_do_neg_inf",
      targetId: "head",
      property: "drawOrder",
      coords: { ParamAngleX: 30 },
      value: -Infinity,
    });
    expect(validateProject(negInf).errors.some((e) => e.code === "KEYFORM_VALUE_NON_FINITE")).toBe(true);

    // Invalid cubic-bezier control point x outside [0, 1] rejected by schema
    const badCurve = structuredClone(base) as unknown as { keyforms: unknown[] };
    badCurve.keyforms.push({
      id: "kf_bad_curve",
      targetId: "head",
      property: "rotation",
      coords: { ParamAngleX: 30 },
      value: 15,
      curve: [-0.1, 0, 1.2, 1],
    });
    const curveRes = validateProject(badCurve);
    expect(curveRes.ok).toBe(false);
    expect(curveRes.errors.some((e) => e.code === "SCHEMA_INVALID")).toBe(true);
  });

  it("validates and round-trips M4 set_tint SceneOp and multiplyColor/screenColor keyforms", () => {
    const base = makeBaseProject();
    base.nodes.push({
      id: "warp_m4",
      type: "warp_deformer",
      name: "Warp M4",
      parentId: null,
      bounds: { x: 0, y: 0, width: 100, height: 100 },
      cols: 2,
      rows: 2,
      interpolation: "bilinear",
      controlPoints: [
        [0, 0],
        [100, 0],
        [0, 100],
        [100, 100],
      ],
    });

    const step1 = applyOperations(base, [
      {
        op: "set_tint",
        nodeId: "head",
        multiplyColor: [0.8, 0.7, 0.9, 1],
        screenColor: [0.2, 0.05, 0.05, 0],
      },
      {
        op: "set_keyform",
        keyform: {
          id: "kf_mul_tint",
          targetId: "head",
          property: "multiplyColor",
          coords: { ParamAngleX: 30 },
          value: [0.5, 0.6, 1, 1],
        },
      },
      {
        op: "set_keyform",
        keyform: {
          id: "kf_scr_tint",
          targetId: "pupil",
          property: "screenColor",
          coords: { ParamAngleX: 30 },
          value: [0.4, 0.1, 0.1, 0],
        },
      },
    ]);
    expect(step1.warnings).toHaveLength(0);
    expect(validateProject(step1.project).ok).toBe(true);
    const head1 = step1.project.nodes[0];
    expect(head1.type === "mesh" && head1.multiplyColor).toEqual([0.8, 0.7, 0.9, 1]);
    expect(head1.type === "mesh" && head1.screenColor).toEqual([0.2, 0.05, 0.05, 0]);

    // Update then clear tint and round-trip back to base (undefined fields removed)
    const step2 = applyOperations(step1.project, [
      {
        op: "set_tint",
        nodeId: "head",
        multiplyColor: [1, 0.9, 0.9, 0.8],
        screenColor: null,
      },
    ]);
    const head2 = step2.project.nodes[0];
    expect(head2.type === "mesh" && head2.multiplyColor).toEqual([1, 0.9, 0.9, 0.8]);
    expect(head2.type === "mesh" && head2.screenColor).toBeUndefined();

    const undone2 = applyOperations(step2.project, step2.inverseOps);
    expect(undone2.project).toEqual(step1.project);
    const undone1 = applyOperations(undone2.project, step1.inverseOps);
    expect(undone1.project).toEqual(base);

    // Reject type mismatch and non-mesh target
    const bad = structuredClone(base);
    bad.keyforms.push(
      {
        id: "kf_tint_type",
        targetId: "head",
        property: "multiplyColor",
        coords: { ParamAngleX: 0 },
        value: [1, 2],
      },
      {
        id: "kf_tint_target",
        targetId: "warp_m4",
        property: "screenColor",
        coords: { ParamAngleX: 0 },
        value: [0.5, 0.5, 0.5, 1],
      },
    );
    const badRes = validateProject(bad);
    expect(badRes.ok).toBe(false);
    expect(badRes.errors.some((e) => e.code === "KEYFORM_VALUE_TYPE_MISMATCH")).toBe(true);
    expect(badRes.errors.some((e) => e.code === "KEYFORM_INVALID_TARGET")).toBe(true);

    // Reject out-of-range channel (> 1) via schema
    const outOfRange = structuredClone(base) as unknown as { keyforms: unknown[] };
    outOfRange.keyforms.push({
      id: "kf_tint_oor",
      targetId: "head",
      property: "multiplyColor",
      coords: { ParamAngleX: 0 },
      value: [1.5, 0, 0, 1],
    });
    const oorRes = validateProject(outOfRange);
    expect(oorRes.ok).toBe(false);
    expect(oorRes.errors.some((e) => e.code === "SCHEMA_INVALID")).toBe(true);
  });
});
