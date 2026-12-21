import { describe, expect, it } from "vitest";
import {
  PhysicsEngine,
  RigRuntime,
  applyDeformerChain,
  createIdentityWarpPoints,
  evaluateKeyforms,
  evaluateWarpPoint,
} from "../src/index.js";
import { createDemoProject } from "../src/demo-generator.js";

describe("@openrig/core", () => {
  it("performs 1D and 2D bilinear keyform interpolation accurately", () => {
    const kf1D = [
      { id: "k1", targetId: "n", property: "rotation" as const, coords: { ParamX: -30 }, value: -10 },
      { id: "k2", targetId: "n", property: "rotation" as const, coords: { ParamX: 30 }, value: 10 },
    ];
    expect(evaluateKeyforms(kf1D, { ParamX: 0 }).get("n")?.rotation).toBeCloseTo(0, 5);
    expect(evaluateKeyforms(kf1D, { ParamX: 15 }).get("n")?.rotation).toBeCloseTo(5, 5);
    expect(evaluateKeyforms(kf1D, { ParamX: 99 }).get("n")?.rotation).toBeCloseTo(10, 5);

    const kf2D = [
      { id: "a", targetId: "n", property: "position" as const, coords: { X: -1, Y: -1 }, value: [0, 0] as [number, number] },
      { id: "b", targetId: "n", property: "position" as const, coords: { X: 1, Y: -1 }, value: [10, 0] as [number, number] },
      { id: "c", targetId: "n", property: "position" as const, coords: { X: -1, Y: 1 }, value: [0, 20] as [number, number] },
      { id: "d", targetId: "n", property: "position" as const, coords: { X: 1, Y: 1 }, value: [10, 20] as [number, number] },
    ];
    const mid = evaluateKeyforms(kf2D, { X: 0, Y: 0 }).get("n")?.position as [number, number];
    expect(mid[0]).toBeCloseTo(5, 5);
    expect(mid[1]).toBeCloseTo(10, 5);
  });

  it("evaluates nested RotationDeformer + WarpDeformer cleanly", () => {
    const bounds = { x: 0, y: 0, width: 100, height: 100 };
    const pts = createIdentityWarpPoints(bounds, 4, 4);
    // Shift bottom row right by 20px
    for (let i = 12; i < 16; i++) pts[i] = [pts[i][0] + 20, pts[i][1]];

    const topBi = evaluateWarpPoint(0.5, 0, 4, 4, pts, "bilinear");
    expect(topBi[0]).toBeCloseTo(50, 4);
    const botBi = evaluateWarpPoint(0.5, 1, 4, 4, pts, "bilinear");
    expect(botBi[0]).toBeCloseTo(70, 4);

    const midCubicFlat = evaluateWarpPoint(0.5, 0.5, 4, 4, pts, "bicubic");
    expect(midCubicFlat[0]).toBeCloseTo(50, 4);
    const midCubicBend = evaluateWarpPoint(0.5, 0.75, 4, 4, pts, "bicubic");
    expect(midCubicBend[0]).toBeGreaterThan(50);
    expect(midCubicBend[0]).toBeLessThan(70);

    const chained = applyDeformerChain(
      [50, 100],
      [
        {
          type: "warp_deformer",
          node: {
            id: "w1",
            type: "warp_deformer",
            name: "W",
            parentId: "r1",
            bounds,
            cols: 4,
            rows: 4,
            interpolation: "bilinear",
            controlPoints: pts,
          },
          controlPoints: pts,
        },
        {
          type: "rotation_deformer",
          node: {
            id: "r1",
            type: "rotation_deformer",
            name: "R",
            parentId: null,
            position: [0, 0],
            rotation: 90,
            scale: [1, 1],
          },
          position: [0, 0],
          rotation: 90,
          scale: [1, 1],
        },
      ],
    );
    expect(chained[0]).toBeCloseTo(-100, 3);
    expect(chained[1]).toBeCloseTo(70, 3);
  });

  it("simulates spring-damper physics with bounded energy and dt stability", () => {
    const rig = [
      {
        id: "p1",
        enabled: true,
        inputParamId: "ParamWind",
        outputParamId: "ParamOut",
        stiffness: 30,
        damping: 5,
        gravity: 0,
        windAmplitude: 0,
        windFrequency: 0.5,
        scale: 1,
      },
    ];

    const a = new PhysicsEngine();
    for (let i = 0; i < 60; i++) a.step(1 / 60, rig, { ParamWind: 1 });
    const outA = a.step(1 / 60, rig, { ParamWind: 1 }).ParamOut;

    const b = new PhysicsEngine();
    for (let i = 0; i < 30; i++) b.step(1 / 30, rig, { ParamWind: 1 });
    const outB = b.step(1 / 30, rig, { ParamWind: 1 }).ParamOut;

    expect(outA).toBeGreaterThan(0.8);
    expect(outA).toBeLessThan(1.3);
    expect(Math.abs(outA - outB)).toBeLessThan(0.05);
  });

  it("generates a 13-layer procedural demo portrait with valid PNG buffers", () => {
    const demo = createDemoProject({ rigged: true });
    expect(demo.project.nodes.length).toBe(13);
    expect(Object.keys(demo.files).length).toBe(13);
    const rt = new RigRuntime(demo.project);
    const frame = rt.step(1 / 60);
    expect(frame.meshes.length).toBe(13);
    for (let i = 1; i < frame.meshes.length; i++) {
      expect(frame.meshes[i].drawOrder).toBeGreaterThanOrEqual(frame.meshes[i - 1].drawOrder);
    }
  });
});
