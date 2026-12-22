import { RigRuntime } from "@openrig/core";
import { createDemoProject } from "@openrig/core/demo";
import { createDemoProjectRaw } from "@openrig/core/demo-raw";
import { OpenRigProject, RotationDeformerNode } from "@openrig/spec";
import { describe, expect, it } from "vitest";
import { bakeModifier, getBuiltinModifierPlugins } from "../src/index.js";

function maxVertexDelta(a: Float32Array, b: Float32Array): number {
  expect(a.length).toBe(b.length);
  let max = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > max) max = d;
  }
  return max;
}

describe("@openrig/modifiers compile vs bake parity", () => {
  const plugins = getBuiltinModifierPlugins();

  it("matches mesh vertices within 1e-3 px across all 5 modifiers when baked", () => {
    const { project } = createDemoProject({ rigged: true });
    expect(project.modifiers.length).toBe(5);

    const testPoses: Record<string, number>[] = [
      {
        ParamAngleX: 0,
        ParamAngleY: 0,
        ParamBreath: 0,
        ParamEyeLOpen: 1,
        ParamEyeROpen: 1,
        ParamMouthOpenY: 0,
        ParamMouthForm: 0,
        ParamWind: 0,
      },
      {
        ParamAngleX: -25,
        ParamAngleY: 18,
        ParamBreath: 0.9,
        ParamEyeLOpen: 0.1,
        ParamEyeROpen: 0,
        ParamMouthOpenY: 1,
        ParamMouthForm: -1,
        ParamWind: -0.8,
      },
      {
        ParamAngleX: 28,
        ParamAngleY: -15,
        ParamBreath: 0.4,
        ParamEyeLOpen: 1,
        ParamEyeROpen: 0.5,
        ParamMouthOpenY: 1,
        ParamMouthForm: 1,
        ParamWind: 1,
      },
      {
        ParamAngleX: 12,
        ParamAngleY: 10,
        ParamBreath: 0.6,
        ParamEyeLOpen: 0.85,
        ParamEyeROpen: 0.85,
        ParamMouthOpenY: 0.45,
        ParamMouthForm: 0.5,
        ParamWind: 0.3,
      },
      {
        ParamAngleX: -10,
        ParamAngleY: -8,
        ParamBreath: 0.2,
        ParamEyeLOpen: 0.7,
        ParamEyeROpen: 0.7,
        ParamMouthOpenY: 0,
        ParamMouthForm: -0.6,
        ParamWind: -0.3,
      },
    ];

    for (const mod of project.modifiers) {
      const baked = bakeModifier(project, mod.id);
      expect(baked.modifiers.some((m) => m.id === mod.id)).toBe(false);

      const rtCompiled = new RigRuntime(project, plugins);
      const rtBaked = new RigRuntime(baked, plugins);

      for (const pose of testPoses) {
        const fc = rtCompiled.step(1 / 60, pose, false);
        const fb = rtBaked.step(1 / 60, pose, false);
        expect(fb.meshes.length).toBe(fc.meshes.length);
        for (let i = 0; i < fc.meshes.length; i++) {
          const delta = maxVertexDelta(fc.meshes[i].vertices, fb.meshes[i].vertices);
          expect(delta, `modifier=${mod.id}, mesh=${fc.meshes[i].nodeId}`).toBeLessThan(1e-3);
        }
      }
    }
  });

  it("matches compile vs bake parity for lip_sync with jawIds across extreme and intermediate poses", () => {
    const { project } = createDemoProjectRaw({ rigged: true });
    const lipMod = project.modifiers.find((m) => m.type === "lip_sync");
    expect(lipMod).toBeDefined();
    if (!lipMod || lipMod.type !== "lip_sync") return;
    lipMod.jawIds = ["head"];

    const baked = bakeModifier(project, lipMod.id);
    const rtCompiled = new RigRuntime(project, plugins);
    const rtBaked = new RigRuntime(baked, plugins);

    const poses: Record<string, number>[] = [];
    for (const openY of [0, 0.35, 1]) {
      for (const form of [-1, -0.4, 0, 0.6, 1]) {
        poses.push({ ParamMouthOpenY: openY, ParamMouthForm: form });
      }
    }

    for (const pose of poses) {
      const fc = rtCompiled.step(0, pose, false);
      const fb = rtBaked.step(0, pose, false);
      for (let i = 0; i < fc.meshes.length; i++) {
        expect(
          maxVertexDelta(fc.meshes[i].vertices, fb.meshes[i].vertices),
          `openY=${pose.ParamMouthOpenY}, form=${pose.ParamMouthForm}, mesh=${fc.meshes[i].nodeId}`,
        ).toBeLessThan(1e-3);
      }
    }

    // Verify jaw drop displacement when ParamMouthOpenY = 1
    const closed = rtCompiled.step(0, { ParamMouthOpenY: 0, ParamMouthForm: 0 }, false);
    const open = rtCompiled.step(0, { ParamMouthOpenY: 1, ParamMouthForm: 0 }, false);
    const headClosed = closed.meshes.find((m) => m.nodeId === "head")!;
    const headOpen = open.meshes.find((m) => m.nodeId === "head")!;
    expect(headOpen.vertices[1] - headClosed.vertices[1]).toBeCloseTo(lipMod.jawDropPx, 3);
  });

  it("produces visible deformation for breath, blink, hair_sway, head_parallax, and lip_sync", () => {
    const { project } = createDemoProject({ rigged: true });
    const rt = new RigRuntime(project, plugins);

    const def = rt.step(0, project.presets.default, false);
    const blink = rt.step(0, project.presets.blink, false);
    const lookL = rt.step(0, project.presets.look_left, false);
    const lookR = rt.step(0, project.presets.look_right, false);
    const smile = rt.step(0, project.presets.smile, false);
    const openWide = rt.step(0, { ParamMouthOpenY: 1, ParamMouthForm: 0 }, false);

    const find = (f: typeof def, id: string) => f.meshes.find((m) => m.nodeId === id)!;
    expect(find(blink, "eye_white_l").opacity).toBeLessThan(0.5);
    expect(maxVertexDelta(find(blink, "eyelid_l").vertices, find(def, "eyelid_l").vertices)).toBeGreaterThan(5);
    expect(maxVertexDelta(find(lookL, "pupil_l").vertices, find(lookR, "pupil_l").vertices)).toBeGreaterThan(15);
    expect(maxVertexDelta(find(smile, "mouth").vertices, find(def, "mouth").vertices)).toBeGreaterThan(1);
    expect(maxVertexDelta(find(openWide, "mouth").vertices, find(def, "mouth").vertices)).toBeGreaterThan(3);

    // Warm up wind physics so hair sways noticeably
    let sway = def;
    for (let i = 0; i < 45; i++) sway = rt.step(1 / 60, { ParamWind: 1 }, false);
    expect(maxVertexDelta(find(sway, "hair_back").vertices, find(def, "hair_back").vertices)).toBeGreaterThan(8);
  });

  it("supports head_parallax when headNode is a rotation_deformer (rotation + translation)", () => {
    const { project: base } = createDemoProjectRaw({ rigged: true });
    const project: OpenRigProject = structuredClone(base);

    const headMesh = project.nodes.find((n) => n.id === "head")!;
    const headDeformer: RotationDeformerNode = {
      id: "head_rot_deformer",
      type: "rotation_deformer",
      name: "头部旋转变形器",
      parentId: null,
      position: [256, 360],
      rotation: 0,
      scale: [1, 1],
    };
    headMesh.parentId = headDeformer.id;
    project.nodes.unshift(headDeformer);

    const headParallax = project.modifiers.find((m) => m.type === "head_parallax");
    expect(headParallax).toBeDefined();
    if (!headParallax || headParallax.type !== "head_parallax") return;

    // Isolate only head_parallax driving the rotation_deformer
    headParallax.headNodeId = headDeformer.id;
    headParallax.affectedIds = [];
    headParallax.pupilIds = [];
    project.modifiers = [headParallax];

    const baked = bakeModifier(project, headParallax.id);
    const rtCompiled = new RigRuntime(project, plugins);
    const rtBaked = new RigRuntime(baked, plugins);

    const fRest = rtCompiled.step(0, { ParamAngleX: 0, ParamAngleY: 0 }, false);
    const fTurn = rtCompiled.step(0, { ParamAngleX: 30, ParamAngleY: 30 }, false);
    const fTurnBaked = rtBaked.step(0, { ParamAngleX: 30, ParamAngleY: 30 }, false);

    // Child mesh (eye_white_l -> head -> head_rot_deformer) must rotate and translate
    const eyeRest = fRest.meshes.find((m) => m.nodeId === "eye_white_l")!;
    const eyeTurn = fTurn.meshes.find((m) => m.nodeId === "eye_white_l")!;
    const eyeTurnBaked = fTurnBaked.meshes.find((m) => m.nodeId === "eye_white_l")!;

    // Verify rotation + translation effect on child mesh relative to rest
    const expectedDx = headParallax.rangeX * 0.25;
    const expectedDy = headParallax.rangeY * 0.3;
    const rad = (headParallax.tiltDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const [px, py] = headDeformer.position;
    const rx = eyeRest.vertices[0] - px;
    const ry = eyeRest.vertices[1] - py;
    const expectedX = px + rx * cos - ry * sin + expectedDx;
    const expectedY = py + rx * sin + ry * cos + expectedDy;

    expect(eyeTurn.vertices[0]).toBeCloseTo(expectedX, 3);
    expect(eyeTurn.vertices[1]).toBeCloseTo(expectedY, 3);

    // Verify compile vs bake parity across all meshes
    for (let i = 0; i < fTurn.meshes.length; i++) {
      expect(maxVertexDelta(fTurn.meshes[i].vertices, fTurnBaked.meshes[i].vertices)).toBeLessThan(1e-3);
    }
  });

  it("throws when attempting to bake a disabled modifier", () => {
    const { project } = createDemoProjectRaw({ rigged: true });
    const mod = project.modifiers.find((m) => m.id === "mod_lip_sync")!;
    mod.enabled = false;

    expect(() => bakeModifier(project, "mod_lip_sync")).toThrow(
      "Cannot bake disabled modifier: mod_lip_sync",
    );
  });
});
