import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "@openrig/spec";
import {
  toolModifierBake,
  toolProjectCreateDemo,
  toolProjectExportPlayer,
  toolProjectValidate,
  toolRigAutoSetup,
  toolRigSynthesizeCorners,
  toolSceneApplyOps,
  toolSceneInspect,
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
});
