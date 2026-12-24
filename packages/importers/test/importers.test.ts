import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writePsdBuffer } from "ag-psd";
import { PNG } from "pngjs";
import { applyOperations, OpenRigProject, SCHEMA_VERSION, validateProject } from "@openrig/spec";
import { describe, expect, it } from "vitest";
import {
  importPngFolderToProject,
  importPsdToProject,
  inferSemanticRole,
  STANDARD_IMPORT_PARAM_IDS,
  suggestAutoRigOps,
} from "../src/index.js";

function makeSolidImageData(w: number, h: number, r: number, g: number, b: number, a = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { width: w, height: h, data };
}

function makePngWithPadding(
  fullW: number,
  fullH: number,
  box: { x: number; y: number; w: number; h: number } | null,
): Buffer {
  const png = new PNG({ width: fullW, height: fullH });
  if (box) {
    for (let y = box.y; y < box.y + box.h; y++) {
      for (let x = box.x; x < box.x + box.w; x++) {
        const idx = (y * fullW + x) * 4;
        png.data[idx] = 120;
        png.data[idx + 1] = 180;
        png.data[idx + 2] = 240;
        png.data[idx + 3] = 255;
      }
    }
  }
  return PNG.sync.write(png);
}

describe("@openrig/importers", () => {
  it("round-trips a synthetic PSD with clipping layers and labeled overview", () => {
    const tmp = mkdtempSync(join(tmpdir(), "openrig-psd-test-"));
    try {
      const psdPath = join(tmp, "sample.psd");
      const outDir = join(tmp, "proj");
      const buf = writePsdBuffer({
        width: 128,
        height: 128,
        children: [
          {
            name: "eye_white",
            left: 20,
            top: 30,
            imageData: makeSolidImageData(40, 24, 255, 255, 255) as unknown as ImageData,
          },
          {
            name: "pupil",
            left: 30,
            top: 32,
            clipping: true,
            imageData: makeSolidImageData(16, 16, 30, 110, 220) as unknown as ImageData,
          },
        ],
      });
      writeFileSync(psdPath, buf);

      const res = importPsdToProject(psdPath, outDir);
      expect(res.layerCount).toBe(2);
      expect(res.project.glue).toEqual([]);
      expect(existsSync(res.rigPath)).toBe(true);
      expect(existsSync(res.overviewPath)).toBe(true);
      expect(readFileSync(res.overviewPath).length).toBeGreaterThan(200);

      const pupil = res.project.nodes[1];
      expect(pupil.type).toBe("mesh");
      if (pupil.type === "mesh") {
        expect(pupil.clipTo?.targetIds).toEqual([res.project.nodes[0].id]);
        expect(pupil.position).toEqual([30, 32]);
      }

      const valid = validateProject(res.project);
      expect(valid.ok).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("propagates ancestor group hidden and opacity states in PSD import", () => {
    const tmp = mkdtempSync(join(tmpdir(), "openrig-psd-group-test-"));
    try {
      const psdPath = join(tmp, "grouped.psd");
      const outDir = join(tmp, "proj");
      const buf = writePsdBuffer({
        width: 128,
        height: 128,
        children: [
          {
            name: "VisibleGroup",
            opacity: 0.5,
            hidden: false,
            children: [
              {
                name: "head",
                opacity: 0.6,
                hidden: false,
                left: 10,
                top: 10,
                imageData: makeSolidImageData(40, 40, 250, 220, 200) as unknown as ImageData,
              },
              {
                name: "HiddenSubGroup",
                opacity: 0.8,
                hidden: true,
                children: [
                  {
                    name: "mouth",
                    opacity: 0.5,
                    hidden: false,
                    left: 20,
                    top: 30,
                    imageData: makeSolidImageData(12, 8, 200, 90, 90) as unknown as ImageData,
                  },
                ],
              },
            ],
          },
        ],
      });
      writeFileSync(psdPath, buf);

      const res = importPsdToProject(psdPath, outDir, { autoRig: true });
      expect(res.layerCount).toBe(2);

      const head = res.project.nodes.find((n) => n.name === "head");
      const mouth = res.project.nodes.find((n) => n.name === "mouth");
      expect(head?.type).toBe("mesh");
      expect(mouth?.type).toBe("mesh");
      if (head?.type === "mesh" && mouth?.type === "mesh") {
        expect(head.visible).toBe(true);
        expect(head.opacity).toBeCloseTo(0.3, 1);
        expect(head.semanticRole).toBe("head");

        expect(mouth.visible).toBe(false);
        expect(mouth.opacity).toBeCloseTo(0.2, 1);
        expect(mouth.semanticRole).toBe("mouth");
        expect(mouth.parentId).toBe(head.id);
      }

      const valid = validateProject(res.project);
      expect(valid.ok).toBe(true);
      expect(valid.errors).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("isolates PSD clipping per group, propagates clipped groups, and emits all 11 standard parameters", () => {
    const tmp = mkdtempSync(join(tmpdir(), "openrig-psd-clip-scope-"));
    try {
      const psdPath = join(tmp, "scoped.psd");
      const outDir = join(tmp, "proj");
      const buf = writePsdBuffer({
        width: 128,
        height: 128,
        children: [
          {
            name: "GroupA",
            children: [
              {
                name: "baseA",
                left: 0,
                top: 0,
                imageData: makeSolidImageData(32, 32, 200, 100, 100) as unknown as ImageData,
              },
            ],
          },
          {
            name: "GroupB",
            children: [
              {
                name: "firstB",
                left: 10,
                top: 10,
                clipping: true,
                imageData: makeSolidImageData(16, 16, 100, 200, 100) as unknown as ImageData,
              },
              {
                name: "baseB",
                left: 12,
                top: 12,
                imageData: makeSolidImageData(24, 24, 100, 100, 200) as unknown as ImageData,
              },
              {
                name: "shadeB",
                left: 14,
                top: 14,
                clipping: true,
                imageData: makeSolidImageData(12, 12, 50, 50, 100) as unknown as ImageData,
              },
            ],
          },
          {
            name: "ClippedGroup",
            clipping: true,
            children: [
              {
                name: "groupShade",
                left: 16,
                top: 16,
                imageData: makeSolidImageData(12, 12, 255, 255, 0) as unknown as ImageData,
              },
            ],
          },
          {
            name: "empty",
            left: 0,
            top: 0,
            imageData: makeSolidImageData(8, 8, 0, 0, 0, 0) as unknown as ImageData,
          },
          {
            name: "orphanAfterEmpty",
            left: 20,
            top: 20,
            clipping: true,
            imageData: makeSolidImageData(10, 10, 255, 0, 255) as unknown as ImageData,
          },
        ],
      });
      writeFileSync(psdPath, buf);

      const res = importPsdToProject(psdPath, outDir);
      expect(validateProject(res.project).ok).toBe(true);
      expect(res.project.parameters.map((p) => p.id)).toEqual([...STANDARD_IMPORT_PARAM_IDS]);
      expect(res.project.parameters).toHaveLength(11);

      const byName = new Map(res.project.nodes.map((n) => [n.name, n]));
      const firstB = byName.get("firstB");
      const baseB = byName.get("baseB");
      const shadeB = byName.get("shadeB");
      const groupShade = byName.get("groupShade");
      const orphan = byName.get("orphanAfterEmpty");

      expect(firstB?.type === "mesh" && firstB.clipTo).toBeUndefined();
      expect(shadeB?.type === "mesh" && shadeB.clipTo?.targetIds).toEqual([baseB!.id]);
      expect(groupShade?.type === "mesh" && groupShade.clipTo?.targetIds).toEqual([
        firstB!.id,
        baseB!.id,
        shadeB!.id,
      ]);
      expect(orphan?.type === "mesh" && orphan.clipTo).toBeUndefined();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("auto-trims PNG folder imports with trimBox and handles transparent fallback", () => {
    const tmp = mkdtempSync(join(tmpdir(), "openrig-png-trim-test-"));
    try {
      const inDir = join(tmp, "layers");
      const outTrimmed = join(tmp, "out_trimmed");
      const outUntrimmed = join(tmp, "out_untrimmed");
      mkdirSync(inDir, { recursive: true });

      writeFileSync(
        join(inDir, "01_head.png"),
        makePngWithPadding(100, 120, { x: 25, y: 15, w: 40, h: 50 }),
      );
      writeFileSync(
        join(inDir, "02_empty_fx.png"),
        makePngWithPadding(100, 120, null),
      );

      const trimmedRes = importPngFolderToProject(inDir, outTrimmed, { autoRig: true });
      expect(trimmedRes.project.glue).toEqual([]);
      expect(trimmedRes.project.parameters.map((p) => p.id)).toEqual([...STANDARD_IMPORT_PARAM_IDS]);
      expect(trimmedRes.project.meta.canvas).toEqual({ width: 512, height: 512 });

      const headNode = trimmedRes.project.nodes[0];
      const emptyNode = trimmedRes.project.nodes[1];
      expect(headNode.type).toBe("mesh");
      expect(emptyNode.type).toBe("mesh");
      if (headNode.type === "mesh" && emptyNode.type === "mesh") {
        expect(headNode.position).toEqual([25, 15]);
        expect(headNode.semanticRole).toBe("head");
        expect(trimmedRes.project.assets[headNode.assetId].width).toBe(40);
        expect(trimmedRes.project.assets[headNode.assetId].height).toBe(50);
        expect(trimmedRes.project.assets[headNode.assetId].trimBox).toEqual([25, 15, 40, 50]);

        expect(emptyNode.position).toEqual([0, 0]);
        expect(trimmedRes.project.assets[emptyNode.assetId].width).toBe(100);
        expect(trimmedRes.project.assets[emptyNode.assetId].height).toBe(120);
        expect(trimmedRes.project.assets[emptyNode.assetId].trimBox).toEqual([0, 0, 100, 120]);
      }
      expect(validateProject(trimmedRes.project).ok).toBe(true);

      const untrimmedRes = importPngFolderToProject(inDir, outUntrimmed, { trim: false });
      const rawHead = untrimmedRes.project.nodes[0];
      if (rawHead.type === "mesh") {
        expect(rawHead.position).toEqual([0, 0]);
        expect(untrimmedRes.project.assets[rawHead.assetId].width).toBe(100);
        expect(untrimmedRes.project.assets[rawHead.assetId].height).toBe(120);
        expect(untrimmedRes.project.assets[rawHead.assetId].trimBox).toBeUndefined();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("infers bilingual semantic roles across all supported roles", () => {
    const cases: Array<[string, string]> = [
      ["背景光环", "bg"],
      ["bg_backdrop", "bg"],
      ["后发", "hair_back"],
      ["hair_back_long", "hair_back"],
      ["身体与水手服", "body"],
      ["body_torso", "body"],
      ["脖子", "neck"],
      ["neck_shadow", "neck"],
      ["脸部与眉毛", "head"],
      ["head_base", "head"],
      ["左耳", "ear_l"],
      ["right_ear", "ear_r"],
      ["左眼白", "eye_white_l"],
      ["eye_white_r", "eye_white_r"],
      ["左瞳孔", "pupil_l"],
      ["pupilR", "pupil_r"],
      ["左睫毛/眼睑", "eyelid_l"],
      ["eyelid_r", "eyelid_r"],
      ["左眉毛", "eyebrow_l"],
      ["right_eyebrow", "eyebrow_r"],
      ["嘴巴", "mouth"],
      ["mouth_line", "mouth"],
      ["左前发刘海", "hair_front_l"],
      ["right_bangs", "hair_front_r"],
      ["中刘海", "hair_front_c"],
      ["蝴蝶结发饰", "accessory"],
      ["前髪_左", "hair_front_l"],
      ["後ろ髪", "hair_back"],
      ["白目_L", "eye_white_l"],
      ["黒目_R", "pupil_r"],
      ["まつげ_右", "eyelid_r"],
      ["まゆ_左", "eyebrow_l"],
      ["上唇", "mouth"],
      ["顔", "head"],
      ["素体顔", "head"],
      ["eye_highlight_l", "pupil_l"],
      ["fx_sparkles", "custom"],
    ];

    for (const [name, expected] of cases) {
      expect(inferSemanticRole(name)).toBe(expected);
    }
  });

  it("suggestAutoRigOps builds valid hierarchy, clipping, zDepth, and selective modifiers", () => {
    const makeLayer = (id: string, name: string, drawOrder: number) => ({
      node: {
        id,
        type: "mesh" as const,
        name,
        parentId: null,
        assetId: id,
        semanticRole: "custom" as const,
        position: [100, 100] as [number, number],
        pivot: [0.5, 0.5] as [number, number],
        rotation: 0,
        scale: [1, 1] as [number, number],
        zDepth: 0,
        drawOrder,
        opacity: 1,
        visible: true,
        blendMode: "normal" as const,
        meshSpec: { kind: "grid" as const, cols: 4, rows: 4 },
      },
      asset: { path: `assets/layers/${id}.png`, width: 64, height: 64 },
    });

    const layers = [
      makeLayer("l1", "背景光环", 10),
      makeLayer("l2", "后发", 20),
      makeLayer("l3", "身体", 30),
      makeLayer("l4", "脸部", 40),
      makeLayer("l5", "左眼白", 50),
      makeLayer("l6", "右眼白", 60),
      makeLayer("l7", "左瞳孔", 70),
      makeLayer("l8", "右瞳孔", 80),
      makeLayer("l9", "左眼睑", 90),
      makeLayer("l10", "右眼睑", 100),
      makeLayer("l11", "嘴巴", 110),
      makeLayer("l12", "左前发刘海", 120),
      makeLayer("l13", "右前发刘海", 130),
      makeLayer("l14", "蝴蝶结发饰", 140),
      makeLayer("l15", "sparkle_fx", 150),
    ];

    const rawProject: OpenRigProject = {
      schemaVersion: SCHEMA_VERSION,
      meta: { name: "Test AutoRig", canvas: { width: 512, height: 512 } },
      assets: Object.fromEntries(layers.map((l) => [l.node.id, l.asset])),
      parameters: [
        { id: "ParamAngleX", name: "转头 X", min: -30, max: 30, default: 0 },
        { id: "ParamAngleY", name: "转头 Y", min: -30, max: 30, default: 0 },
      ],
      nodes: layers.map((l) => l.node),
      keyforms: [],
      modifiers: [],
      physics: [],
      glue: [],
      presets: {},
    };

    const ops = suggestAutoRigOps(rawProject);
    const { project: rigged } = applyOperations(rawProject, ops);

    const validation = validateProject(rigged);
    expect(validation.ok).toBe(true);
    expect(validation.errors).toEqual([]);
    expect(validation.warnings).toEqual([]);

    const byId = new Map(rigged.nodes.map((n) => [n.id, n]));
    expect(byId.get("l4")?.parentId).toBeNull();
    expect(byId.get("l3")?.parentId).toBeNull();
    expect(byId.get("l5")?.parentId).toBe("l4");
    expect(byId.get("l7")?.parentId).toBe("l4");
    expect(byId.get("l11")?.parentId).toBe("l4");
    expect(byId.get("l12")?.parentId).toBe("l4");

    const pupilL = byId.get("l7");
    const pupilR = byId.get("l8");
    expect(pupilL?.type === "mesh" && pupilL.clipTo?.targetIds).toEqual(["l5"]);
    expect(pupilR?.type === "mesh" && pupilR.clipTo?.targetIds).toEqual(["l6"]);

    const bg = byId.get("l1");
    const frontHairL = byId.get("l12");
    expect(bg?.type === "mesh" && bg.zDepth).toBeLessThan(0);
    expect(frontHairL?.type === "mesh" && frontHairL.zDepth).toBeGreaterThan(0.5);
    expect(frontHairL?.type === "mesh" && frontHairL.pivot).toEqual([0.65, 0.08]);

    const modTypes = rigged.modifiers.map((m) => m.type).sort();
    expect(modTypes).toEqual(["blink", "breath", "hair_sway", "head_parallax", "lip_sync"]);

    // Partial project (mouth only): should ONLY create lip_sync modifier
    const mouthOnly: OpenRigProject = {
      schemaVersion: SCHEMA_VERSION,
      meta: { name: "Mouth Only", canvas: { width: 256, height: 256 } },
      assets: { m1: { path: "assets/layers/m1.png", width: 32, height: 16 } },
      parameters: [],
      nodes: [makeLayer("m1", "mouth", 10).node],
      keyforms: [],
      modifiers: [],
      physics: [],
      glue: [],
      presets: {},
    };
    const partialOps = suggestAutoRigOps(mouthOnly);
    const { project: partialRigged } = applyOperations(mouthOnly, partialOps);
    expect(partialRigged.modifiers.map((m) => m.type)).toEqual(["lip_sync"]);
    expect(validateProject(partialRigged).ok).toBe(true);
  });

  it("parents clipped-to-head custom layers, routes jaw layers, and stays idempotent", () => {
    const makeLayer = (
      id: string,
      name: string,
      drawOrder: number,
      clipTo?: { targetIds: string[] },
    ) => ({
      node: {
        id,
        type: "mesh" as const,
        name,
        parentId: null,
        assetId: id,
        semanticRole: "custom" as const,
        position: [100, 100] as [number, number],
        pivot: [0.5, 0.5] as [number, number],
        rotation: 0,
        scale: [1, 1] as [number, number],
        zDepth: 0,
        drawOrder,
        opacity: 1,
        visible: true,
        blendMode: "normal" as const,
        ...(clipTo ? { clipTo } : {}),
        meshSpec: { kind: "grid" as const, cols: 4, rows: 4 },
      },
      asset: { path: `assets/layers/${id}.png`, width: 64, height: 64 },
    });

    const layers = [
      makeLayer("head_base", "顔", 10),
      makeLayer("blush_shadow", "blush_shadow", 20, { targetIds: ["head_base"] }),
      makeLayer("pupil_l", "黒目_L", 30),
      makeLayer("mouth_main", "上唇", 40),
      makeLayer("jaw_main", "下颌", 50),
    ];

    const raw: OpenRigProject = {
      schemaVersion: SCHEMA_VERSION,
      meta: { name: "JP/Clipped AutoRig", canvas: { width: 512, height: 512 } },
      assets: Object.fromEntries(layers.map((l) => [l.node.id, l.asset])),
      parameters: [],
      nodes: layers.map((l) => l.node),
      keyforms: [],
      modifiers: [],
      physics: [],
      glue: [],
      presets: {},
    };

    const firstOps = suggestAutoRigOps(raw);
    expect(firstOps.length).toBeGreaterThan(0);
    const { project: rigged } = applyOperations(raw, firstOps);
    expect(validateProject(rigged).ok).toBe(true);

    const blush = rigged.nodes.find((n) => n.id === "blush_shadow");
    expect(blush?.parentId).toBe("head_base");
    expect(blush?.type === "mesh" && blush.clipTo?.targetIds).toEqual(["head_base"]);

    const lipSync = rigged.modifiers.find((m) => m.type === "lip_sync");
    expect(lipSync?.type === "lip_sync" && lipSync.mouthIds).toEqual(["mouth_main"]);
    expect(lipSync?.type === "lip_sync" && lipSync.jawIds).toEqual(["jaw_main"]);

    const paramIds = rigged.parameters.map((p) => p.id);
    expect(paramIds).toContain("ParamAngleZ");
    expect(paramIds).toContain("ParamEyeBallX");
    expect(paramIds).toContain("ParamEyeBallY");

    // Strict idempotency
    expect(suggestAutoRigOps(rigged)).toEqual([]);
  });

  it("keeps auto-rig.ts and psd-common.ts strictly Node-free", () => {
    for (const rel of ["../src/auto-rig.ts", "../src/psd-common.ts"]) {
      const src = readFileSync(join(__dirname, rel), "utf-8");
      expect(src, rel).not.toMatch(/from\s+["']node:/);
      expect(src, rel).not.toMatch(/from\s+["']pngjs["']/);
      expect(src, rel).not.toMatch(/from\s+["']ag-psd["']/);
    }
  });
});
