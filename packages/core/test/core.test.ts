import { describe, expect, it } from "vitest";
import { OpenRigProject, SCHEMA_VERSION, applyOperations } from "@openrig/spec";
import {
  PhysicsEngine,
  RigRuntime,
  applyDeformerChain,
  applySingleDeformer,
  buildCornerSynthesisOps,
  canvasToMeshLocal,
  canvasToWarpLocal,
  createAutoGluePairs,
  createIdentityWarpPoints,
  evaluateCurve,
  evaluateKeyforms,
  evaluateWarpPoint,
  generateContourMeshFromRgba,
} from "../src/index.js";
import { createDemoProject } from "../src/demo-generator.js";
import { createDemoProjectRaw } from "../src/demo-raw.js";
import { PNG } from "pngjs";

function makeBaseProject(partial?: Partial<OpenRigProject>): OpenRigProject {
  return {
    schemaVersion: SCHEMA_VERSION,
    meta: { name: "Test", canvas: { width: 512, height: 512 } },
    assets: {
      a1: { path: "a1.png", width: 100, height: 100 },
      a2: { path: "a2.png", width: 100, height: 100 },
    },
    parameters: [
      { id: "ParamAngleX", name: "X", min: -30, max: 30, default: 0 },
      { id: "ParamAngleY", name: "Y", min: -30, max: 30, default: 0 },
      { id: "ParamBreath", name: "Breath", min: 0, max: 1, default: 0 },
    ],
    nodes: [],
    keyforms: [],
    modifiers: [],
    physics: [],
    glue: [],
    presets: {},
    ...partial,
  };
}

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

  it("evaluates nested RotationDeformer + WarpDeformer cleanly including translation", () => {
    const bounds = { x: 0, y: 0, width: 100, height: 100 };
    const pts = createIdentityWarpPoints(bounds, 4, 4);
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
          translation: [15, -5],
          rotation: 90,
          scale: [1, 1],
        },
      ],
    );
    expect(chained[0]).toBeCloseTo(-85, 3);
    expect(chained[1]).toBeCloseTo(65, 3);

    // RotationDeformer scales & rotates around rest position pivot BEFORE adding translation
    const single = applySingleDeformer([20, 10], {
      type: "rotation_deformer",
      node: {
        id: "r2",
        type: "rotation_deformer",
        name: "R2",
        parentId: null,
        position: [10, 10],
        rotation: 0,
        scale: [1, 1],
      },
      position: [10, 10],
      translation: [5, 7],
      rotation: 90,
      scale: [2, 1],
    });
    // (20-10)*2 = 20, rotated 90deg -> (0, 20), + pivot (10,10) + translation (5,7) = (15, 37)
    expect(single[0]).toBeCloseTo(15, 4);
    expect(single[1]).toBeCloseTo(37, 4);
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

  it("generates alpha-aware Delaunay contour meshes with length guard and 2x2 fallback", () => {
    // Length guard
    expect(() => generateContourMeshFromRgba(new Uint8Array(10), 10, 10)).toThrow(RangeError);
    expect(() => generateContourMeshFromRgba(new Uint8Array(100), 0, 10)).toThrow(RangeError);

    // Fallback when < 3 opaque pixels
    const sparse = new Uint8ClampedArray(16 * 16 * 4);
    sparse[3] = 255;
    sparse[7] = 255;
    const fb = generateContourMeshFromRgba(sparse, 16, 16);
    expect(fb.vertexCount).toBe(9);
    expect(fb.triangleCount).toBe(8);

    // Circle silhouette
    const w = 64;
    const h = 64;
    const circle = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (Math.hypot(x - 32, y - 32) <= 18) {
          const i = (y * w + x) * 4;
          circle[i] = 200;
          circle[i + 1] = 120;
          circle[i + 2] = 80;
          circle[i + 3] = 255;
        }
      }
    }

    const resA = generateContourMeshFromRgba(circle, w, h, {
      density: 6,
      alphaThreshold: 16,
      paddingPx: 2,
    });
    const resB = generateContourMeshFromRgba(circle, w, h, {
      density: 6,
      alphaThreshold: 16,
      paddingPx: 2,
    });

    expect(resA.triangleCount).toBeGreaterThan(10);
    expect(resA.vertexCount).toBeGreaterThan(8);
    expect(resA.vertices.length).toBe(resA.vertexCount * 2);
    expect(resA.uvs.length).toBe(resA.vertexCount * 2);
    expect(resA.triangles.length).toBe(resA.triangleCount * 3);
    expect(resA.contourParams).toEqual({ density: 6, alphaThreshold: 16, paddingPx: 2 });
    // Deterministic output
    expect(resA.triangles).toEqual(resB.triangles);
    expect(resA.vertices).toEqual(resB.vertices);

    // Valid UVs and non-degenerate triangles
    for (let i = 0; i < resA.uvs.length; i++) {
      expect(resA.uvs[i]).toBeGreaterThanOrEqual(0);
      expect(resA.uvs[i]).toBeLessThanOrEqual(1);
    }
    for (let t = 0; t < resA.triangles.length; t += 3) {
      const i0 = resA.triangles[t];
      const i1 = resA.triangles[t + 1];
      const i2 = resA.triangles[t + 2];
      expect(i0).toBeLessThan(resA.vertexCount);
      expect(i1).toBeLessThan(resA.vertexCount);
      expect(i2).toBeLessThan(resA.vertexCount);
      const ax = resA.vertices[i0 * 2];
      const ay = resA.vertices[i0 * 2 + 1];
      const bx = resA.vertices[i1 * 2];
      const by = resA.vertices[i1 * 2 + 1];
      const cx = resA.vertices[i2 * 2];
      const cy = resA.vertices[i2 * 2 + 1];
      const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      expect(Math.abs(cross)).toBeGreaterThan(1e-6);
    }
  });

  it("handles sparse 2D interpolation and synthesizes 2D corners without double-counting", () => {
    // Sparse 2D grid: (-1, -1)=0, (1, -1)=10, (1, 1)=30 (missing (-1, 1))
    const sparse2D = [
      { id: "s1", targetId: "n", property: "rotation" as const, coords: { X: -1, Y: -1 }, value: 0 },
      { id: "s2", targetId: "n", property: "rotation" as const, coords: { X: 1, Y: -1 }, value: 10 },
      { id: "s3", targetId: "n", property: "rotation" as const, coords: { X: 1, Y: 1 }, value: 30 },
    ];
    expect(evaluateKeyforms(sparse2D, { X: 0, Y: 1 }).get("n")?.rotation).toBeCloseTo(15, 5);

    // Build 2D corner synthesis from 1D axis keys + explicit 2D corner + unrelated ParamBreath
    const project = makeBaseProject({
      keyforms: [
        { id: "x_neg", targetId: "head", property: "position", coords: { ParamAngleX: -30 }, value: [-12, 0] },
        { id: "x_zero", targetId: "head", property: "position", coords: { ParamAngleX: 0 }, value: [0, 0] },
        { id: "x_pos", targetId: "head", property: "position", coords: { ParamAngleX: 30 }, value: [12, 0] },
        { id: "y_neg", targetId: "head", property: "position", coords: { ParamAngleY: -30 }, value: [0, -8] },
        { id: "y_pos", targetId: "head", property: "position", coords: { ParamAngleY: 30 }, value: [0, 8] },
        // Explicit authored 2D corner that must NOT be overwritten
        { id: "explicit_tr", targetId: "head", property: "position", coords: { ParamAngleX: 30, ParamAngleY: 30 }, value: [20, 15] },
        // Unrelated parameter bindings that must stay untouched
        { id: "breath_zero", targetId: "head", property: "position", coords: { ParamBreath: 0 }, value: [0, 0] },
        { id: "breath_pos", targetId: "head", property: "position", coords: { ParamBreath: 1 }, value: [0, -5] },
        // Multiplicative scale test
        { id: "sc_x", targetId: "head", property: "scale", coords: { ParamAngleX: 30 }, value: [1.2, 1] },
        { id: "sc_y", targetId: "head", property: "scale", coords: { ParamAngleY: 30 }, value: [1, 1.5] },
      ],
    });

    const posOps = buildCornerSynthesisOps(project, {
      targetId: "head",
      property: "position",
      paramX: "ParamAngleX",
      paramY: "ParamAngleY",
    });

    // Must remove all 5 pure-1D bindings and emit 8 set_keyform ops (9 grid points minus 1 explicit 2D corner)
    const removeOps = posOps.filter((o) => o.op === "remove_keyform");
    const setOps = posOps.filter((o) => o.op === "set_keyform");
    expect(removeOps.length).toBe(5);
    expect(setOps.length).toBe(8);

    const scOps = buildCornerSynthesisOps(project, {
      targetId: "head",
      property: "scale",
      paramX: "ParamAngleX",
      paramY: "ParamAngleY",
    });

    const applied = applyOperations(project, [...posOps, ...scOps]);
    const next = applied.project;

    // Unrelated ParamBreath binding remains intact
    expect(next.keyforms.some((k) => k.id === "breath_pos")).toBe(true);
    // Explicit 2D corner preserved untouched
    expect(next.keyforms.find((k) => k.id === "explicit_tr")?.value).toEqual([20, 15]);
    // Pure 1D bindings removed
    expect(next.keyforms.some((k) => k.id === "x_neg")).toBe(false);

    // Evaluate at synthesized corner (-30, -30): [-12, -8] (no double-counting!)
    const evalTL = evaluateKeyforms(next.keyforms, { ParamAngleX: -30, ParamAngleY: -30, ParamBreath: 0 }).get("head");
    expect(evalTL?.position).toEqual([-12, -8]);

    // Explicit corner + breath composes cleanly
    const evalTR = evaluateKeyforms(next.keyforms, { ParamAngleX: 30, ParamAngleY: 30, ParamBreath: 1 }).get("head");
    expect(evalTR?.position).toEqual([20, 10]); // [20, 15] + [0, -5]
    expect((evalTR?.scale as [number, number])[0]).toBeCloseTo(1.2, 5);
    expect((evalTR?.scale as [number, number])[1]).toBeCloseTo(1.5, 5);
  });

  it("evaluates sequential nearest-to-root MeshNode + Deformer hierarchy, debugWarps alignment, and canvasToWarpLocal", () => {
    const warpBounds = { x: 120, y: 120, width: 60, height: 60 };
    const warpPts = createIdentityWarpPoints(warpBounds, 3, 3);
    const project = makeBaseProject({
      nodes: [
        {
          id: "root_mesh",
          type: "mesh",
          name: "RootMesh",
          parentId: null,
          assetId: "a1",
          position: [0, 0],
          pivot: [0.5, 0.5], // rest pivot [50, 50]
          rotation: 0,
          scale: [2, 1],
          zDepth: 0,
          drawOrder: 1,
          opacity: 0.8,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
        {
          id: "mid_rot",
          type: "rotation_deformer",
          name: "MidRot",
          parentId: "root_mesh",
          position: [100, 100],
          rotation: 90,
          scale: [1, 1],
        },
        {
          id: "child_warp",
          type: "warp_deformer",
          name: "ChildWarp",
          parentId: "mid_rot",
          bounds: warpBounds,
          cols: 3,
          rows: 3,
          interpolation: "bilinear",
          controlPoints: warpPts,
        },
        {
          id: "leaf_mesh",
          type: "mesh",
          name: "LeafMesh",
          parentId: "child_warp",
          assetId: "a2",
          position: [120, 120],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 2,
          opacity: 0.5,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
      ],
      keyforms: [
        { id: "k_root_pos", targetId: "root_mesh", property: "position", coords: { ParamAngleX: 30 }, value: [10, -20] },
        { id: "k_rot_pos", targetId: "mid_rot", property: "position", coords: { ParamAngleX: 30 }, value: [5, 5] },
        {
          id: "k_warp_d",
          targetId: "child_warp",
          property: "warp_deltas",
          coords: { ParamAngleX: 30 },
          value: warpPts.map(() => [4, -6] as [number, number]),
        },
      ],
    });

    const rt = new RigRuntime(project);
    const pose = { ParamAngleX: 30 };
    const frame = rt.step(1 / 60, pose);

    const leaf = frame.meshes.find((m) => m.nodeId === "leaf_mesh")!;
    const debugWarp = frame.debugWarps.find((w) => w.nodeId === "child_warp")!;
    expect(leaf).toBeDefined();
    expect(debugWarp).toBeDefined();
    expect(leaf.opacity).toBeCloseTo(0.4, 5); // 0.8 * 0.5

    // Verify debugWarp corner 0 matches leaf vertex 0 (both start at [120,120] + [4,-6] = [124,114] in warp output)
    expect(debugWarp.controlPoints[0][0]).toBeCloseTo(leaf.vertices[0], 4);
    expect(debugWarp.controlPoints[0][1]).toBeCloseTo(leaf.vertices[1], 4);

    // Check exact analytical forward values for corner (120, 120):
    // 1. child_warp shifts (120,120) -> (124, 114)
    // 2. mid_rot pivot (100,100), rot=90, translation=[5,5]:
    //    dx=24, dy=14 -> rot90: (-14, 24) -> +(100,100)+(5,5) = (91, 129)
    // 3. root_mesh pivot (50,50), scale=[2,1], rot=0, translation=[10,-20]:
    //    (91-50)*2 + 50 + 10 = 142; (129-50)*1 + 50 - 20 = 109
    expect(leaf.vertices[0]).toBeCloseTo(142, 4);
    expect(leaf.vertices[1]).toBeCloseTo(109, 4);

    // Verify canvasToWarpLocal inverts ancestor chain (mid_rot + root_mesh) back to (124, 114)
    const localPt = canvasToWarpLocal([142, 109], "child_warp", project, pose);
    expect(localPt[0]).toBeCloseTo(124, 4);
    expect(localPt[1]).toBeCloseTo(114, 4);

    // Also test Newton-Raphson inversion through an ancestor WarpDeformer (bicubic)
    const parentWarpBounds = { x: 0, y: 0, width: 200, height: 200 };
    const parentWarpPts = createIdentityWarpPoints(parentWarpBounds, 4, 4);
    // Non-linear deformation on bottom control points
    for (let i = 12; i < 16; i++) {
      parentWarpPts[i] = [parentWarpPts[i][0] + 18, parentWarpPts[i][1] - 10];
    }
    const nestedWarpProject = makeBaseProject({
      nodes: [
        {
          id: "outer_warp",
          type: "warp_deformer",
          name: "OuterWarp",
          parentId: null,
          bounds: parentWarpBounds,
          cols: 4,
          rows: 4,
          interpolation: "bicubic",
          controlPoints: parentWarpPts,
        },
        {
          id: "inner_warp",
          type: "warp_deformer",
          name: "InnerWarp",
          parentId: "outer_warp",
          bounds: { x: 40, y: 40, width: 100, height: 100 },
          cols: 3,
          rows: 3,
          interpolation: "bilinear",
          controlPoints: createIdentityWarpPoints({ x: 40, y: 40, width: 100, height: 100 }, 3, 3),
        },
      ],
    });
    const rtNested = new RigRuntime(nestedWarpProject);
    const innerDbg = rtNested.step(0).debugWarps.find((w) => w.nodeId === "inner_warp")!;
    // Control point 7 is at local (90, 140)
    const worldSample = innerDbg.controlPoints[7];
    const recovered = canvasToWarpLocal(worldSample, "inner_warp", nestedWarpProject, {});
    expect(recovered[0]).toBeCloseTo(90, 3);
    expect(recovered[1]).toBeCloseTo(140, 3);
    const recoveredFromRt = rtNested.canvasToWarpLocal(worldSample, "inner_warp", {});
    expect(recoveredFromRt[0]).toBeCloseTo(90, 3);
    expect(recoveredFromRt[1]).toBeCloseTo(140, 3);
  });

  it("converges seam vertices with GlueConstraint and discovers pairs via createAutoGluePairs", () => {
    const project = makeBaseProject({
      nodes: [
        {
          id: "mesh_a",
          type: "mesh",
          name: "A",
          parentId: null,
          assetId: "a1",
          position: [0, 0],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 1,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
        {
          id: "mesh_b",
          type: "mesh",
          name: "B",
          parentId: null,
          assetId: "a2",
          position: [104, 0], // Right edge of A is x=100, left edge of B is x=104 (4px gap)
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 2,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
      ],
    });

    const rtNoGlue = new RigRuntime(project);
    const baseFrame = rtNoGlue.step(0);
    const autoPairs = createAutoGluePairs(baseFrame, "mesh_a", "mesh_b", 8);
    expect(autoPairs.length).toBe(2); // top-right/top-left and bottom-right/bottom-left

    const projectWithGlue: OpenRigProject = {
      ...project,
      glue: [
        {
          id: "g1",
          name: "Seam",
          enabled: true,
          meshAId: "mesh_a",
          meshBId: "mesh_b",
          bias: 0.5,
          strength: 1,
          pairs: autoPairs.map((p) => ({ ...p, weight: 1 })),
        },
      ],
    };

    const rtGlue = new RigRuntime(projectWithGlue);
    const gluedFrame = rtGlue.step(0);
    const mA = gluedFrame.meshes.find((m) => m.nodeId === "mesh_a")!;
    const mB = gluedFrame.meshes.find((m) => m.nodeId === "mesh_b")!;

    for (const pair of autoPairs) {
      const ax = mA.vertices[pair.indexA * 2];
      const ay = mA.vertices[pair.indexA * 2 + 1];
      const bx = mB.vertices[pair.indexB * 2];
      const by = mB.vertices[pair.indexB * 2 + 1];
      expect(Math.hypot(ax - bx, ay - by)).toBeLessThan(1e-4);
      expect(ax).toBeCloseTo(102, 4);
    }

    // Bounds of modified meshes were updated
    expect(mA.bounds.width).toBeCloseTo(102, 4);
    expect(mB.bounds.x).toBeCloseTo(102, 4);
  });

  it("generates a 13-layer procedural demo portrait with parity between createDemoProjectRaw and createDemoProject", () => {
    const raw = createDemoProjectRaw({ rigged: true });
    const demo = createDemoProject({ rigged: true });

    expect(raw.project.schemaVersion).toBe(SCHEMA_VERSION);
    expect(raw.project.nodes.length).toBe(13);
    expect(raw.layers.length).toBe(13);
    expect(raw.project.glue).toEqual([]);
    expect(raw.project.modifiers.some((m) => m.id === "mod_lip_sync" && m.type === "lip_sync")).toBe(true);
    expect(raw.project.parameters.some((p) => p.id === "ParamMouthOpenY")).toBe(true);
    expect(raw.project.parameters.some((p) => p.id === "ParamMouthForm")).toBe(true);
    expect(raw.project.presets.smile).toEqual({
      ParamMouthForm: 1,
      ParamMouthOpenY: 0.25,
      ParamEyeLOpen: 0.85,
      ParamEyeROpen: 0.85,
    });

    expect(demo.project.nodes.length).toBe(13);
    expect(Object.keys(demo.files).length).toBe(13);
    for (const layer of raw.layers) {
      const asset = demo.project.assets[layer.id];
      const pngBuf = demo.files[asset.path];
      expect(pngBuf).toBeDefined();
      const decoded = PNG.sync.read(pngBuf);
      expect(decoded.width).toBe(layer.width);
      expect(decoded.height).toBe(layer.height);
      expect(Buffer.compare(decoded.data, Buffer.from(layer.rgba))).toBe(0);
    }

    const rt = new RigRuntime(demo.project);
    const frame = rt.step(1 / 60);
    expect(frame.meshes.length).toBe(13);
    for (let i = 1; i < frame.meshes.length; i++) {
      expect(frame.meshes[i].drawOrder).toBeGreaterThanOrEqual(frame.meshes[i - 1].drawOrder);
    }
  });

  it("applies local vertex_deltas through mesh transforms and parent deformers without mutating cached MeshData", () => {
    const project = makeBaseProject({
      parameters: [{ id: "ParamSmile", name: "Smile", min: 0, max: 1, default: 0 }],
      nodes: [
        {
          id: "rot_parent",
          type: "rotation_deformer",
          name: "Rot",
          parentId: null,
          position: [200, 200],
          rotation: 90,
          scale: [1, 1],
        },
        {
          id: "mouth",
          type: "mesh",
          name: "Mouth",
          parentId: "rot_parent",
          assetId: "a1", // 100x100
          position: [150, 150],
          pivot: [0.5, 0.5], // pivotCanvas before parent = [200, 200]
          rotation: 0,
          scale: [2, 1],
          zDepth: 0,
          drawOrder: 10,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 }, // 4 vertices
        },
      ],
      keyforms: [
        {
          id: "kf_vd_0",
          targetId: "mouth",
          property: "vertex_deltas",
          coords: { ParamSmile: 0 },
          value: [[0, 0], [0, 0], [0, 0], [0, 0]],
        },
        {
          id: "kf_vd_1",
          targetId: "mouth",
          property: "vertex_deltas",
          coords: { ParamSmile: 1 },
          value: [[10, -20], [0, 0], [0, 0], [0, 0]],
        },
      ],
    });

    const rt = new RigRuntime(project);
    const f0 = rt.step(0, { ParamSmile: 0 });
    const f50 = rt.step(0, { ParamSmile: 0.5 });
    const f100 = rt.step(0, { ParamSmile: 1 });
    const f0Again = rt.step(0, { ParamSmile: 0 });

    const m0 = f0.meshes[0];
    const m50 = f50.meshes[0];
    const m100 = f100.meshes[0];
    const m0Again = f0Again.meshes[0];

    // Vertex 0 local rest is (0, 0), pivotLocal is (50, 50):
    // scale [2, 1] -> (-100, -50), parent rot +90 around (200, 200) -> (250, 100)
    expect(m0.vertices[0]).toBeCloseTo(250, 4);
    expect(m0.vertices[1]).toBeCloseTo(100, 4);

    // At 100%: vertex 0 local becomes (10, -20) -> relative (-40, -70) -> scaled (-80, -70)
    // -> parent rot +90 around (200, 200) -> (270, 120)
    expect(m100.vertices[0]).toBeCloseTo(270, 4);
    expect(m100.vertices[1]).toBeCloseTo(120, 4);

    // At 50%: interpolated halfway -> (260, 110)
    expect(m50.vertices[0]).toBeCloseTo(260, 4);
    expect(m50.vertices[1]).toBeCloseTo(110, 4);

    // Other vertices stay completely unshifted and vertex index order is stable
    for (let i = 2; i < m0.vertices.length; i++) {
      expect(m100.vertices[i]).toBeCloseTo(m0.vertices[i], 4);
    }
    expect(Array.from(m0Again.vertices)).toEqual(Array.from(m0.vertices));
    expect(Array.from(m100.indices)).toEqual(Array.from(m0.indices));
  });

  it("interpolates and sorts dynamic drawOrder at runtime and composes independent axes additively", () => {
    const project = makeBaseProject({
      parameters: [
        { id: "ParamArmDepth", name: "Arm Depth", min: 0, max: 1, default: 0 },
        { id: "ParamExtraOrder", name: "Extra", min: 0, max: 1, default: 0 },
      ],
      nodes: [
        {
          id: "torso",
          type: "mesh",
          name: "Torso",
          parentId: null,
          assetId: "a1",
          position: [0, 0],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 40,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
        {
          id: "arm",
          type: "mesh",
          name: "Arm",
          parentId: null,
          assetId: "a2",
          position: [0, 0],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 50,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
      ],
      keyforms: [
        { id: "arm_do_0", targetId: "arm", property: "drawOrder", coords: { ParamArmDepth: 0 }, value: 0 },
        { id: "arm_do_1", targetId: "arm", property: "drawOrder", coords: { ParamArmDepth: 1 }, value: -30 },
        { id: "arm_ex_0", targetId: "arm", property: "drawOrder", coords: { ParamExtraOrder: 0 }, value: 0 },
        { id: "arm_ex_1", targetId: "arm", property: "drawOrder", coords: { ParamExtraOrder: 1 }, value: 25 },
      ],
    });

    const rt = new RigRuntime(project);

    const f0 = rt.step(0, { ParamArmDepth: 0, ParamExtraOrder: 0 });
    expect(f0.meshes.map((m) => m.nodeId)).toEqual(["torso", "arm"]);
    expect(f0.meshes[1].drawOrder).toBeCloseTo(50, 5);

    const fHalf = rt.step(0, { ParamArmDepth: 0.5, ParamExtraOrder: 0 });
    expect(fHalf.meshes.map((m) => m.nodeId)).toEqual(["arm", "torso"]);
    expect(fHalf.meshes[0].drawOrder).toBeCloseTo(35, 5);

    const f1 = rt.step(0, { ParamArmDepth: 1, ParamExtraOrder: 0 });
    expect(f1.meshes.map((m) => m.nodeId)).toEqual(["arm", "torso"]);
    expect(f1.meshes[0].drawOrder).toBeCloseTo(20, 5);

    // Independent axis adds: 50 + (-30) + 25 = 45 -> back in front of torso (40)
    const fComposed = rt.step(0, { ParamArmDepth: 1, ParamExtraOrder: 1 });
    expect(fComposed.meshes.map((m) => m.nodeId)).toEqual(["torso", "arm"]);
    expect(fComposed.meshes[1].drawOrder).toBeCloseTo(45, 5);
  });

  it("synthesizes 3D Cartesian corners via Boolean lattice inclusion-exclusion with zero-denom guards and new properties", () => {
    const project = makeBaseProject({
      parameters: [
        { id: "ParamAngleX", name: "X", min: -30, max: 30, default: 0 },
        { id: "ParamAngleY", name: "Y", min: -30, max: 30, default: 0 },
        { id: "ParamAngleZ", name: "Z", min: -30, max: 30, default: 0 },
        { id: "ParamBreath", name: "Breath", min: 0, max: 1, default: 0 },
      ],
      nodes: [
        {
          id: "head",
          type: "mesh",
          name: "Head",
          parentId: null,
          assetId: "a1",
          position: [0, 0],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 10,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 }, // 4 vertices
        },
      ],
      keyforms: [
        // 1D axes for position
        { id: "px_neg", targetId: "head", property: "position", coords: { ParamAngleX: -30 }, value: [-10, 0] },
        { id: "px_pos", targetId: "head", property: "position", coords: { ParamAngleX: 30 }, value: [10, 0] },
        { id: "py_neg", targetId: "head", property: "position", coords: { ParamAngleY: -30 }, value: [0, -6] },
        { id: "py_pos", targetId: "head", property: "position", coords: { ParamAngleY: 30 }, value: [0, 6] },
        { id: "pz_neg", targetId: "head", property: "position", coords: { ParamAngleZ: -30 }, value: [-2, -1] },
        { id: "pz_pos", targetId: "head", property: "position", coords: { ParamAngleZ: 30 }, value: [2, 1] },
        // Custom 2D sub-face corner on (X=30, Y=30) with residual (+5, +4) beyond [10, 6]
        { id: "pxy_pos", targetId: "head", property: "position", coords: { ParamAngleX: 30, ParamAngleY: 30 }, value: [15, 10] },
        // Explicit 3D corner that must NOT be overwritten
        { id: "pxyz_explicit", targetId: "head", property: "position", coords: { ParamAngleX: -30, ParamAngleY: -30, ParamAngleZ: -30 }, value: [-99, -88] },
        // Unrelated parameter bindings that must remain intact
        { id: "p_breath_0", targetId: "head", property: "position", coords: { ParamBreath: 0 }, value: [0, 0] },
        { id: "p_breath", targetId: "head", property: "position", coords: { ParamBreath: 1 }, value: [0, -3] },

        // Multiplicative 3D opacity with a zero axis value (zero-denom protection)
        { id: "op_x", targetId: "head", property: "opacity", coords: { ParamAngleX: 30 }, value: 0 },
        { id: "op_y", targetId: "head", property: "opacity", coords: { ParamAngleY: 30 }, value: 0.5 },
        { id: "op_z", targetId: "head", property: "opacity", coords: { ParamAngleZ: 30 }, value: 0.8 },

        // Multiplicative 3D scale
        { id: "sc_x", targetId: "head", property: "scale", coords: { ParamAngleX: 30 }, value: [1.2, 1] },
        { id: "sc_y", targetId: "head", property: "scale", coords: { ParamAngleY: 30 }, value: [1, 1.5] },
        { id: "sc_z", targetId: "head", property: "scale", coords: { ParamAngleZ: 30 }, value: [0.5, 2] },

        // 3D drawOrder and vertex_deltas
        { id: "do_x", targetId: "head", property: "drawOrder", coords: { ParamAngleX: 30 }, value: 5 },
        { id: "do_y", targetId: "head", property: "drawOrder", coords: { ParamAngleY: 30 }, value: -10 },
        { id: "do_z", targetId: "head", property: "drawOrder", coords: { ParamAngleZ: 30 }, value: 2 },
        {
          id: "vd_x",
          targetId: "head",
          property: "vertex_deltas",
          coords: { ParamAngleX: 30 },
          value: [[4, 0], [0, 0], [0, 0], [0, 0]],
        },
        {
          id: "vd_y",
          targetId: "head",
          property: "vertex_deltas",
          coords: { ParamAngleY: 30 },
          value: [[0, 6], [0, 0], [0, 0], [0, 0]],
        },
        {
          id: "vd_z",
          targetId: "head",
          property: "vertex_deltas",
          coords: { ParamAngleZ: 30 },
          value: [[-1, 2], [0, 0], [0, 0], [0, 0]],
        },
      ],
    });

    const axes = ["ParamAngleX", "ParamAngleY", "ParamAngleZ"];
    const posOps = buildCornerSynthesisOps(project, { targetId: "head", property: "position", axes });
    // 7 lower-dim bindings removed (6 1D + 1 2D sub-face), 26 set_keyform emitted (27 - 1 explicit 3D)
    expect(posOps.filter((o) => o.op === "remove_keyform").length).toBe(7);
    expect(posOps.filter((o) => o.op === "set_keyform").length).toBe(26);

    const opOps = buildCornerSynthesisOps(project, { targetId: "head", property: "opacity", axes });
    const scOps = buildCornerSynthesisOps(project, { targetId: "head", property: "scale", axes });
    const doOps = buildCornerSynthesisOps(project, { targetId: "head", property: "drawOrder", axes });
    const vdOps = buildCornerSynthesisOps(project, { targetId: "head", property: "vertex_deltas", axes });

    const { project: next } = applyOperations(project, [
      ...posOps,
      ...opOps,
      ...scOps,
      ...doOps,
      ...vdOps,
    ]);

    expect(next.keyforms.filter((k) => k.property === "position" && !("ParamBreath" in k.coords)).length).toBe(27);
    expect(next.keyforms.some((k) => k.id === "p_breath")).toBe(true);
    expect(next.keyforms.find((k) => k.id === "pxyz_explicit")?.value).toEqual([-99, -88]);

    // Pure 1D corner (-30, 30, -30): [-10, 0] + [0, 6] + [-2, -1] = [-12, 5]
    const cNegPosNeg = evaluateKeyforms(next.keyforms, {
      ParamAngleX: -30,
      ParamAngleY: 30,
      ParamAngleZ: -30,
      ParamBreath: 0,
    }).get("head");
    expect(cNegPosNeg?.position).toEqual([-12, 5]);

    // 3D corner (30, 30, 30) propagates the custom 2D sub-face residual:
    // V(x,y) + V(x,z) + V(y,z) - V(x) - V(y) - V(z) + V(c)
    // = [15,10] + [12,1] + [2,7] - [10,0] - [0,6] - [2,1] + [0,0] = [17, 11]
    const cAllPos = evaluateKeyforms(next.keyforms, {
      ParamAngleX: 30,
      ParamAngleY: 30,
      ParamAngleZ: 30,
      ParamBreath: 0,
    }).get("head");
    expect(cAllPos?.position).toEqual([17, 11]);
    expect(cAllPos?.opacity).toBe(0);
    expect(Number.isFinite(cAllPos?.opacity as number)).toBe(true);
    expect((cAllPos?.scale as [number, number])[0]).toBeCloseTo(0.6, 5);
    expect((cAllPos?.scale as [number, number])[1]).toBeCloseTo(3.0, 5);
    expect(cAllPos?.drawOrder).toBeCloseTo(-3, 5);
    expect((cAllPos?.vertex_deltas as [number, number][])[0]).toEqual([3, 8]);
  });

  it("evaluates nonlinear easing curves accurately while preserving linear and sparse fallback behavior", () => {
    const sampleBezierParametric = (
      u: number,
      p1: number,
      p2: number,
    ) => {
      const c = 3 * p1;
      const b = 3 * (p2 - p1) - c;
      const a = 1 - c - b;
      return ((a * u + b) * u + c) * u;
    };

    // Linear, step, named presets
    expect(evaluateCurve(0)).toBe(0);
    expect(evaluateCurve(0.37, "linear")).toBeCloseTo(0.37, 7);
    expect(evaluateCurve(1, "linear")).toBe(1);
    expect(evaluateCurve(0, "step")).toBe(0);
    expect(evaluateCurve(0.999, "step")).toBe(0);
    expect(evaluateCurve(1, "step")).toBe(1);
    expect(evaluateCurve(0.5, "ease_in_out")).toBeCloseTo(0.5, 5);
    expect(evaluateCurve(0.25, "ease_in")).toBeLessThan(0.25);
    expect(evaluateCurve(0.25, "ease_out")).toBeGreaterThan(0.25);

    // Custom cubic-bezier, overshoot curve, and degenerate boundaries
    const curves: [number, number, number, number][] = [
      [0.25, 0.1, 0.25, 1],
      [0.34, 1.56, 0.64, 1],
      [0, 0, 0, 1],
      [1, 0, 1, 1],
    ];
    for (const c of curves) {
      expect(evaluateCurve(0, c)).toBe(0);
      expect(evaluateCurve(1, c)).toBe(1);
      for (const u of [0.1, 0.25, 0.5, 0.75, 0.9]) {
        const x = sampleBezierParametric(u, c[0], c[2]);
        const expectedY = sampleBezierParametric(u, c[1], c[3]);
        expect(evaluateCurve(x, c)).toBeCloseTo(expectedY, 5);
      }
    }

    // Multi-segment curves: outgoing curve on lo binding controls only its segment
    const multiSeg = [
      { id: "s0", targetId: "n", property: "rotation" as const, coords: { X: -30 }, value: 0, curve: "step" as const },
      { id: "s1", targetId: "n", property: "rotation" as const, coords: { X: 0 }, value: 100 },
      { id: "s2", targetId: "n", property: "rotation" as const, coords: { X: 30 }, value: 200 },
    ];
    expect(evaluateKeyforms(multiSeg, { X: -15 }).get("n")?.rotation).toBeCloseTo(0, 5);
    expect(evaluateKeyforms(multiSeg, { X: 15 }).get("n")?.rotation).toBeCloseTo(150, 5);

    // 2-keyframe fallback when curve is authored only on the final binding
    const twoKeyHi = [
      { id: "h0", targetId: "n", property: "rotation" as const, coords: { X: 0 }, value: 0 },
      { id: "h1", targetId: "n", property: "rotation" as const, coords: { X: 1 }, value: 100, curve: "ease_out" as const },
    ];
    expect(evaluateKeyforms(twoKeyHi, { X: 0.25 }).get("n")?.rotation).toBeGreaterThan(25);

    // 2D sparse grid with curve remains well-behaved
    const sparse2D = [
      { id: "sp1", targetId: "n", property: "rotation" as const, coords: { X: -1, Y: -1 }, value: 0, curve: "ease_in_out" as const },
      { id: "sp2", targetId: "n", property: "rotation" as const, coords: { X: 1, Y: -1 }, value: 10 },
      { id: "sp3", targetId: "n", property: "rotation" as const, coords: { X: 1, Y: 1 }, value: 30 },
    ];
    expect(evaluateKeyforms(sparse2D, { X: 0, Y: 1 }).get("n")?.rotation).toBeCloseTo(15, 4);
  });

  it("evaluates and synthesizes multiplyColor and screenColor without inheriting tints to child meshes", () => {
    const project = makeBaseProject({
      parameters: [
        { id: "ParamBlush", name: "Blush", min: 0, max: 1, default: 0 },
        { id: "ParamShade", name: "Shade", min: 0, max: 1, default: 0 },
      ],
      nodes: [
        {
          id: "head",
          type: "mesh",
          name: "Head",
          parentId: null,
          assetId: "a1",
          position: [0, 0],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 1,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          multiplyColor: [0.8, 0.8, 1, 1],
          screenColor: [0.2, 0, 0, 0],
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
        {
          id: "eye_white",
          type: "mesh",
          name: "Eye White",
          parentId: "head",
          assetId: "a2",
          position: [10, 10],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0.2,
          drawOrder: 2,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
      ],
      keyforms: [
        { id: "hm_0", targetId: "head", property: "multiplyColor", coords: { ParamShade: 0 }, value: [1, 1, 1, 1] },
        { id: "hm_1", targetId: "head", property: "multiplyColor", coords: { ParamShade: 1 }, value: [0.5, 0.5, 1, 1] },
        { id: "hs_0", targetId: "head", property: "screenColor", coords: { ParamBlush: 0 }, value: [0, 0, 0, 0] },
        { id: "hs_1", targetId: "head", property: "screenColor", coords: { ParamBlush: 1 }, value: [0.5, 0.1, 0.1, 0] },
        // Independent axis for multiplyColor composition
        { id: "hmb_0", targetId: "head", property: "multiplyColor", coords: { ParamBlush: 0 }, value: [1, 1, 1, 1] },
        { id: "hmb_1", targetId: "head", property: "multiplyColor", coords: { ParamBlush: 1 }, value: [1, 0.8, 0.8, 1] },
      ],
    });

    const rt = new RigRuntime(project);
    const fMid = rt.step(0, { ParamShade: 0.5, ParamBlush: 1 });
    const head = fMid.meshes.find((m) => m.nodeId === "head")!;
    const eye = fMid.meshes.find((m) => m.nodeId === "eye_white")!;

    // Node multiplyColor [0.8, 0.8, 1, 1] * shade(0.5)=[0.75, 0.75, 1, 1] * blush(1)=[1, 0.8, 0.8, 1]
    expect(head.multiplyColor[0]).toBeCloseTo(0.6, 5);
    expect(head.multiplyColor[1]).toBeCloseTo(0.48, 5);
    expect(head.multiplyColor[2]).toBeCloseTo(0.8, 5);
    expect(head.multiplyColor[3]).toBeCloseTo(1, 5);

    // Node screenColor [0.2, 0, 0, 0] screened with [0.5, 0.1, 0.1, 0]: r = 0.2 + 0.5 - 0.1 = 0.6
    expect(head.screenColor[0]).toBeCloseTo(0.6, 5);
    expect(head.screenColor[1]).toBeCloseTo(0.1, 5);
    expect(head.screenColor[2]).toBeCloseTo(0.1, 5);
    expect(head.screenColor[3]).toBeCloseTo(0, 5);

    // Child mesh MUST keep default untinted colors (no tint inheritance down parentId)
    expect(eye.multiplyColor).toEqual([1, 1, 1, 1]);
    expect(eye.screenColor).toEqual([0, 0, 0, 0]);

    // 2D corner synthesis on multiplyColor and screenColor
    const synthProj = makeBaseProject({
      parameters: [
        { id: "ParamAngleX", name: "X", min: -30, max: 30, default: 0 },
        { id: "ParamAngleY", name: "Y", min: -30, max: 30, default: 0 },
      ],
      keyforms: [
        { id: "mx", targetId: "head", property: "multiplyColor", coords: { ParamAngleX: 30 }, value: [0.5, 1, 1, 1] },
        { id: "my", targetId: "head", property: "multiplyColor", coords: { ParamAngleY: 30 }, value: [0.8, 0.5, 1, 1] },
        { id: "sx", targetId: "head", property: "screenColor", coords: { ParamAngleX: 30 }, value: [0.4, 0, 0, 0] },
        { id: "sy", targetId: "head", property: "screenColor", coords: { ParamAngleY: 30 }, value: [0.3, 0.2, 0, 0] },
      ],
    });
    const mOps = buildCornerSynthesisOps(synthProj, {
      targetId: "head",
      property: "multiplyColor",
      paramX: "ParamAngleX",
      paramY: "ParamAngleY",
    });
    const sOps = buildCornerSynthesisOps(synthProj, {
      targetId: "head",
      property: "screenColor",
      paramX: "ParamAngleX",
      paramY: "ParamAngleY",
    });
    const synthesized = applyOperations(synthProj, [...mOps, ...sOps]).project;
    const corner = evaluateKeyforms(synthesized.keyforms, { ParamAngleX: 30, ParamAngleY: 30 }).get("head")!;
    expect((corner.multiplyColor as number[])[0]).toBeCloseTo(0.4, 5);
    expect((corner.multiplyColor as number[])[1]).toBeCloseTo(0.5, 5);
    expect((corner.screenColor as number[])[0]).toBeCloseTo(0.7, 5);
    expect((corner.screenColor as number[])[1]).toBeCloseTo(0.2, 5);
  });

  it("inverts canvas points into mesh local rest space via canvasToMeshLocal under nested warp, rotation, transform, and vertex_deltas", () => {
    const project = makeBaseProject({
      parameters: [{ id: "ParamPose", name: "Pose", min: 0, max: 1, default: 0 }],
      nodes: [
        {
          id: "outer_warp",
          type: "warp_deformer",
          name: "Outer Warp",
          parentId: null,
          bounds: { x: 0, y: 0, width: 400, height: 400 },
          cols: 2,
          rows: 2,
          interpolation: "bilinear",
          controlPoints: [
            [10, -5],
            [420, 15],
            [-10, 410],
            [405, 395],
          ],
        },
        {
          id: "rot_parent",
          type: "rotation_deformer",
          name: "Rot Parent",
          parentId: "outer_warp",
          position: [200, 200],
          rotation: 28,
          scale: [1.1, 0.9],
        },
        {
          id: "mouth",
          type: "mesh",
          name: "Mouth",
          parentId: "rot_parent",
          assetId: "a1", // 100x100
          position: [150, 150],
          pivot: [0.4, 0.6],
          rotation: -17,
          scale: [1.3, 0.85],
          zDepth: 0,
          drawOrder: 10,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 2, rows: 2 }, // 9 vertices
        },
      ],
      keyforms: [
        {
          id: "kf_vd_0",
          targetId: "mouth",
          property: "vertex_deltas",
          coords: { ParamPose: 0 },
          value: Array.from({ length: 9 }, () => [0, 0] as [number, number]),
        },
        {
          id: "kf_vd_1",
          targetId: "mouth",
          property: "vertex_deltas",
          coords: { ParamPose: 1 },
          value: [
            [8, -6],
            [0, 0],
            [0, 0],
            [0, 0],
            [-4, 9],
            [0, 0],
            [0, 0],
            [0, 0],
            [5, 7],
          ],
        },
      ],
    });

    const rt = new RigRuntime(project);
    const frame = rt.step(0, { ParamPose: 0.75 });
    const mesh = frame.meshes.find((m) => m.nodeId === "mouth")!;

    // Vertex 4 is center of 2x2 grid -> rest local (50, 50), posed delta 0.75 * [-4, 9] = [-3, 6.75]
    const vx4: [number, number] = [mesh.vertices[4 * 2], mesh.vertices[4 * 2 + 1]];
    const localStandalone = canvasToMeshLocal(vx4, "mouth", project, { ParamPose: 0.75 });
    const localRt = rt.canvasToMeshLocal(vx4, "mouth", { ParamPose: 0.75 });

    expect(Math.hypot(localStandalone[0] - 47, localStandalone[1] - 56.75)).toBeLessThan(1e-2);
    expect(Math.hypot(localRt[0] - 47, localRt[1] - 56.75)).toBeLessThan(1e-2);
  });
});
