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

  it("exposes v0.2 spec summary and supports v0.1 backward compatibility + migration", () => {
    const summary = getSpecSummary();
    expect(summary.schemaVersion).toBe("0.2.0");
    expect(summary.modifierTypes).toContain("lip_sync");
    expect(summary.supportsGlue).toBe(true);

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
    expect(migrated.schemaVersion).toBe("0.2.0");
    expect(migrated.glue).toEqual([]);
    expect(migrated).not.toBe(v1Project);
    expect(v1Project.schemaVersion).toBe("0.1.0");
    expect(v1Project.glue).toBeUndefined();
    expect(validateProject(migrated).ok).toBe(true);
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
});
