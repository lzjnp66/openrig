import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  toolModifierBake,
  toolProjectCreateDemo,
  toolProjectExportPlayer,
  toolProjectValidate,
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
});
