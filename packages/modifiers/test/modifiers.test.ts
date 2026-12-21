import { RigRuntime } from "@openrig/core";
import { createDemoProject } from "@openrig/core/demo";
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

  it("matches mesh vertices within 1e-3 px across all 4 modifiers when baked", () => {
    const { project } = createDemoProject({ rigged: true });
    const testPoses: Record<string, number>[] = [
      { ParamAngleX: 0, ParamAngleY: 0, ParamBreath: 0, ParamEyeLOpen: 1, ParamEyeROpen: 1, ParamWind: 0 },
      { ParamAngleX: -25, ParamAngleY: 18, ParamBreath: 0.9, ParamEyeLOpen: 0.1, ParamEyeROpen: 0, ParamWind: -0.8 },
      { ParamAngleX: 28, ParamAngleY: -15, ParamBreath: 0.4, ParamEyeLOpen: 1, ParamEyeROpen: 0.5, ParamWind: 1 },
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

  it("produces visible deformation for breath, blink, hair_sway, and head_parallax", () => {
    const { project } = createDemoProject({ rigged: true });
    const rt = new RigRuntime(project, plugins);

    const def = rt.step(0, project.presets.default, false);
    const blink = rt.step(0, project.presets.blink, false);
    const lookL = rt.step(0, project.presets.look_left, false);
    const lookR = rt.step(0, project.presets.look_right, false);

    const find = (f: typeof def, id: string) => f.meshes.find((m) => m.nodeId === id)!;
    expect(find(blink, "eye_white_l").opacity).toBeLessThan(0.5);
    expect(maxVertexDelta(find(blink, "eyelid_l").vertices, find(def, "eyelid_l").vertices)).toBeGreaterThan(5);
    expect(maxVertexDelta(find(lookL, "pupil_l").vertices, find(lookR, "pupil_l").vertices)).toBeGreaterThan(15);

    // Warm up wind physics so hair sways noticeably
    let sway = def;
    for (let i = 0; i < 45; i++) sway = rt.step(1 / 60, { ParamWind: 1 }, false);
    expect(maxVertexDelta(find(sway, "hair_back").vertices, find(def, "hair_back").vertices)).toBeGreaterThan(8);
  });
});
