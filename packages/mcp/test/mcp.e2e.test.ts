import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "@openrig/spec";
import {
  toolModifierBake,
  toolNodeSetTint,
  toolProjectCreateDemo,
  toolProjectExportPlayer,
  toolProjectValidate,
  toolRenderPoseFrame,
  toolRigAutoSetup,
  toolRigPatchKeyform,
  toolRigSynthesizeCorners,
  toolSceneApplyOps,
  toolSceneInspect,
  toolSceneInspectAtlas,
} from "../src/tools.js";

describe("@openrig/mcp agent workflow", () => {
  it("rigs a raw demo project end-to-end, validates, bakes, and exports player", () => {
    const tmp = mkdtempSync(join(tmpdir(), "openrig-mcp-e2e-"));
    try {
      const projDir = join(tmp, "demo-raw");
      const distDir = join(tmp, "player-dist");

      const created = toolProjectCreateDemo({ outputDir: projDir, rigged: false });
      expect(created.layerCount).toBe(13);

      const inspected = toolSceneInspect({ projectDir: projDir });
      expect(inspected.modifiers).toHaveLength(0);

      const applied = toolSceneApplyOps({
        projectDir: projDir,
        ops: [
          { op: "set_parent", nodeId: "eye_white_l", parentId: "head" },
          { op: "set_parent", nodeId: "pupil_l", parentId: "head" },
          { op: "set_clip", nodeId: "pupil_l", clipTo: { targetIds: ["eye_white_l"] } },
          { op: "set_z_depth", nodeId: "hair_front_l", zDepth: 0.6 },
          { op: "set_pivot", nodeId: "hair_front_l", pivot: [0.65, 0.08] },
          {
            op: "upsert_modifier",
            modifier: {
              id: "mod_breath",
              type: "breath",
              enabled: true,
              bodyIds: ["body"],
              headIds: ["head"],
              amplitudeY: 7,
              scaleAmp: 0.015,
              periodSec: 3.5,
            },
          },
          {
            op: "upsert_modifier",
            modifier: {
              id: "mod_hair",
              type: "hair_sway",
              enabled: true,
              targetIds: ["hair_back", "hair_front_l"],
              anchorEdge: "top",
              amplitudePx: 22,
              stiffness: 24,
              damping: 4,
              windStrength: 0.5,
              phaseOffset: 0,
              cols: 3,
              rows: 4,
            },
          },
        ],
      });
      expect(applied.applied).toBe(true);
      expect(applied.validation.ok).toBe(true);

      const baked = toolModifierBake({ projectDir: projDir, modifierId: "mod_hair" });
      expect(baked.baked).toBe(true);
      expect(baked.physicsCount).toBe(1);
      expect(baked.validation.ok).toBe(true);

      const v = toolProjectValidate({ projectDir: projDir });
      expect(v.ok).toBe(true);
      expect(v.errors).toHaveLength(0);

      const exp = toolProjectExportPlayer({ projectDir: projDir, outputDir: distDir });
      expect(existsSync(join(exp.outputDir, "index.html"))).toBe(true);
      expect(existsSync(join(exp.outputDir, "player.js"))).toBe(true);
      expect(existsSync(join(exp.outputDir, "rig.json"))).toBe(true);
      expect(existsSync(join(exp.outputDir, "assets", "layers", "head.png"))).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports v0.2 auto-rig setup, enriched scene_inspect, corner synthesis, bake, validate, and export", () => {
    const tmp = mkdtempSync(join(tmpdir(), "openrig-mcp-v2-"));
    try {
      const projDir = join(tmp, "demo-raw-v2");
      const distDir = join(tmp, "player-dist-v2");

      toolProjectCreateDemo({ outputDir: projDir, rigged: false });

      const autoRigged = toolRigAutoSetup({ projectDir: projDir });
      expect(autoRigged.applied).toBe(true);
      expect(autoRigged.validation.ok).toBe(true);
      expect(autoRigged.modifierCount).toBeGreaterThanOrEqual(5);

      // Add a warp_deformer, glue constraint, and 1D axis keyforms to inspect & synthesize corners
      const setupExtra = toolSceneApplyOps({
        projectDir: projDir,
        ops: [
          {
            op: "upsert_node",
            node: {
              id: "warp_head",
              type: "warp_deformer",
              name: "Head Warp",
              parentId: null,
              bounds: { x: 100, y: 100, width: 300, height: 300 },
              cols: 2,
              rows: 2,
              interpolation: "bilinear",
              controlPoints: [
                [100, 100],
                [400, 100],
                [100, 400],
                [400, 400],
              ],
            },
          },
          {
            op: "upsert_glue",
            glue: {
              id: "glue_neck_body",
              name: "Neck Seam",
              enabled: true,
              meshAId: "body",
              meshBId: "head",
              bias: 0.5,
              strength: 1,
              pairs: [{ indexA: 0, indexB: 0, weight: 1 }],
            },
          },
          {
            op: "set_keyform",
            keyform: {
              id: "kf_x_neg",
              targetId: "head",
              property: "position",
              coords: { ParamAngleX: -30 },
              value: [-14, 0],
            },
          },
          {
            op: "set_keyform",
            keyform: {
              id: "kf_x_pos",
              targetId: "head",
              property: "position",
              coords: { ParamAngleX: 30 },
              value: [14, 0],
            },
          },
          {
            op: "set_keyform",
            keyform: {
              id: "kf_y_neg",
              targetId: "head",
              property: "position",
              coords: { ParamAngleY: -30 },
              value: [0, -10],
            },
          },
          {
            op: "set_keyform",
            keyform: {
              id: "kf_y_pos",
              targetId: "head",
              property: "position",
              coords: { ParamAngleY: 30 },
              value: [0, 10],
            },
          },
        ],
      });
      expect(setupExtra.applied).toBe(true);
      expect(setupExtra.validation.ok).toBe(true);

      const synth = toolRigSynthesizeCorners({
        projectDir: projDir,
        targetId: "head",
        property: "position",
        paramX: "ParamAngleX",
        paramY: "ParamAngleY",
      });
      expect(synth.applied).toBe(true);
      expect(synth.validation.ok).toBe(true);
      expect(synth.keyformCount).toBe(9);

      const inspected = toolSceneInspect({ projectDir: projDir });
      expect(inspected.schemaVersion).toBe(SCHEMA_VERSION);
      expect(inspected.keyforms).toHaveLength(9);
      expect(inspected.glue).toHaveLength(1);
      expect(inspected.physics).toHaveLength(0);
      expect(inspected.presetNames).toContain("default");
      expect(inspected.presets.default).toBeDefined();

      const headNode = inspected.nodes.find((n) => n.id === "head");
      expect(headNode).toBeDefined();
      expect(headNode).toHaveProperty("position");
      expect(headNode).toHaveProperty("rotation");
      expect(headNode).toHaveProperty("scale");
      expect(headNode).toHaveProperty("opacity");
      expect(headNode).toHaveProperty("visible");
      expect(headNode).toHaveProperty("blendMode");
      expect(headNode).toHaveProperty("meshSpec");

      const warpNode = inspected.nodes.find((n) => n.id === "warp_head");
      expect(warpNode).toBeDefined();
      expect(warpNode).toHaveProperty("bounds");
      expect(warpNode).toHaveProperty("cols", 2);
      expect(warpNode).toHaveProperty("rows", 2);
      expect(warpNode).toHaveProperty("interpolation", "bilinear");
      expect(warpNode).toHaveProperty("controlPoints");

      const baked = toolModifierBake({ projectDir: projDir, modifierId: "mod_hair_sway" });
      expect(baked.baked).toBe(true);
      expect(baked.physicsCount).toBe(1);

      const inspectedAfterBake = toolSceneInspect({ projectDir: projDir });
      expect(inspectedAfterBake.physics).toHaveLength(1);

      const v = toolProjectValidate({ projectDir: projDir });
      expect(v.ok).toBe(true);
      expect(v.errors).toHaveLength(0);

      const exp = toolProjectExportPlayer({ projectDir: projDir, outputDir: distDir });
      expect(existsSync(join(exp.outputDir, "index.html"))).toBe(true);
      expect(existsSync(join(exp.outputDir, "player.js"))).toBe(true);
      expect(existsSync(join(exp.outputDir, "rig.json"))).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports M5 tint, sparse vertex_deltas/curve keyform patching, 3D corner synthesis, atlas audit, and pose frame render", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "openrig-mcp-m5-"));
    try {
      const projDir = join(tmp, "demo-m5");
      toolProjectCreateDemo({ outputDir: projDir, rigged: true });

      // 1. Set and inspect static tint
      const tinted = toolNodeSetTint({
        projectDir: projDir,
        nodeId: "head",
        multiplyColor: [0.9, 0.85, 0.92, 1],
        screenColor: [0.22, 0.06, 0.08, 0],
      });
      expect(tinted.applied).toBe(true);
      expect(tinted.validation.ok).toBe(true);
      expect(tinted.multiplyColor).toEqual([0.9, 0.85, 0.92, 1]);
      expect(tinted.screenColor).toEqual([0.22, 0.06, 0.08, 0]);

      const inspected = toolSceneInspect({ projectDir: projDir });
      expect(inspected.assets.head).toBeDefined();
      const headNode = inspected.nodes.find((n) => n.id === "head") as {
        multiplyColor?: number[];
        screenColor?: number[];
        vertexCount?: number;
      };
      expect(headNode.multiplyColor).toEqual([0.9, 0.85, 0.92, 1]);
      expect(headNode.screenColor).toEqual([0.22, 0.06, 0.08, 0]);
      expect(headNode.vertexCount).toBeGreaterThan(0);
      expect(inspected.summary.tintedNodeIds).toContain("head");

      // Clear screenColor back to undefined
      const cleared = toolNodeSetTint({
        projectDir: projDir,
        nodeId: "head",
        screenColor: null,
      });
      expect(cleared.applied).toBe(true);
      expect(cleared.screenColor).toBeUndefined();

      // 2. Patch sparse vertex_deltas (auto-seeds rest keyform), multiplyColor, and drawOrder keyforms with curves
      const vtxPatch = toolRigPatchKeyform({
        projectDir: projDir,
        targetId: "head",
        property: "vertex_deltas",
        coords: { ParamAngleX: 30 },
        sparseDeltas: [
          { index: 0, delta: [6, -4] },
          { index: 3, delta: [-2, 5] },
        ],
        curve: [0.25, 0.1, 0.25, 1],
      });
      expect(vtxPatch.applied).toBe(true);
      expect(vtxPatch.validation.ok).toBe(true);
      expect(vtxPatch.seededRestKeyformId).toBeDefined();
      expect((vtxPatch.keyform.value as [number, number][])[0]).toEqual([6, -4]);
      expect((vtxPatch.keyform.value as [number, number][])[3]).toEqual([-2, 5]);
      expect((vtxPatch.keyform.value as [number, number][])[1]).toEqual([0, 0]);
      expect(vtxPatch.keyform.curve).toEqual([0.25, 0.1, 0.25, 1]);

      const mulPatch = toolRigPatchKeyform({
        projectDir: projDir,
        targetId: "head",
        property: "multiplyColor",
        coords: { ParamAngleX: 30 },
        value: [0.85, 0.75, 0.9, 1],
        curve: "ease_in_out",
      });
      expect(mulPatch.applied).toBe(true);
      expect(mulPatch.validation.ok).toBe(true);

      const orderPatch = toolRigPatchKeyform({
        projectDir: projDir,
        targetId: "hair_front_l",
        property: "drawOrder",
        coords: { ParamAngleX: 30 },
        value: 20,
        curve: "step",
      });
      expect(orderPatch.applied).toBe(true);
      expect(orderPatch.validation.ok).toBe(true);

      const afterPatches = toolSceneInspect({ projectDir: projDir });
      expect(afterPatches.summary.curvedKeyformCount).toBe(3);
      expect(afterPatches.summary.keyformProperties.vertex_deltas).toBe(2);

      // 3. 3D corner synthesis via axes[]
      const setup3d = toolSceneApplyOps({
        projectDir: projDir,
        ops: [
          {
            op: "set_keyform",
            keyform: { id: "p_x", targetId: "head", property: "position", coords: { ParamAngleX: 30 }, value: [10, 0] },
          },
          {
            op: "set_keyform",
            keyform: { id: "p_y", targetId: "head", property: "position", coords: { ParamAngleY: 30 }, value: [0, 8] },
          },
          {
            op: "set_keyform",
            keyform: { id: "p_b", targetId: "head", property: "position", coords: { ParamBreath: 1 }, value: [0, -3] },
          },
        ],
      });
      expect(setup3d.applied).toBe(true);

      const synth3d = toolRigSynthesizeCorners({
        projectDir: projDir,
        targetId: "head",
        property: "position",
        axes: ["ParamAngleX", "ParamAngleY", "ParamBreath"],
      });
      expect(synth3d.applied).toBe(true);
      expect(synth3d.validation.ok).toBe(true);

      const valid = toolProjectValidate({ projectDir: projDir });
      expect(valid.ok).toBe(true);
      expect(valid.errors).toHaveLength(0);

      // 4. Atlas inspection and batch break estimate
      const atlasAudit = toolSceneInspectAtlas({ projectDir: projDir, pose: "default" });
      expect(atlasAudit.pageCount).toBeGreaterThanOrEqual(1);
      expect(atlasAudit.pages[0].fillRatio).toBeGreaterThan(0);
      expect(atlasAudit.placements.head).toBeDefined();
      expect(atlasAudit.renderEstimate.atlasDrawCalls).toBeLessThan(
        atlasAudit.renderEstimate.standaloneDrawCalls,
      );
      expect(atlasAudit.renderEstimate.batchBreaks.length).toBeGreaterThan(0);

      // 5. Single-frame headless WebGL2 pose render with real stats
      const framePath = join(tmp, "head_pose.png");
      const frameRes = await toolRenderPoseFrame({
        projectDir: projDir,
        outputPath: framePath,
        pose: "smile",
        overrides: { ParamAngleX: 15 },
        useAtlas: true,
      });
      expect(existsSync(framePath)).toBe(true);
      expect(frameRes.stats.atlasPages).toBeGreaterThanOrEqual(1);
      expect(frameRes.stats.mainDrawCalls).toBeGreaterThanOrEqual(1);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
