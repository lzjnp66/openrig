import { describe, expect, it } from "vitest";
import {
  OpenRigProject,
  SCHEMA_VERSION,
  applyOperations,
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
});
