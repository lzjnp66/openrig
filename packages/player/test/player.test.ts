import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "@openrig/spec";

const PKG_DIR = resolve(__dirname, "..");
const DIST_DIR = resolve(PKG_DIR, "dist");

describe("@openrig/player SDK", () => {
  it("declares zero runtime deps, tree-shaking metadata, and clean dist bundles", () => {
    const pkgText = readFileSync(resolve(PKG_DIR, "package.json"), "utf-8");
    const pkg = JSON.parse(pkgText) as {
      name: string;
      version: string;
      sideEffects: boolean;
      dependencies: Record<string, string>;
    };
    expect(pkg.name).toBe("@openrig/player");
    expect(pkg.version).toBe("0.2.0");
    expect(pkg.sideEffects).toBe(false);
    expect(pkg.dependencies).toEqual({});
    expect(pkgText).not.toMatch(/react|zustand|ag-psd|playwright-core|pngjs/i);

    expect(existsSync(resolve(DIST_DIR, "index.js"))).toBe(true);
    expect(existsSync(resolve(DIST_DIR, "drivers.js"))).toBe(true);
    expect(existsSync(resolve(DIST_DIR, "index.d.ts"))).toBe(true);
    expect(existsSync(resolve(DIST_DIR, "drivers.d.ts"))).toBe(true);

    const jsFiles = readdirSync(DIST_DIR).filter((f) => f.endsWith(".js"));
    expect(jsFiles.length).toBeGreaterThanOrEqual(2);

    const forbiddenEverywhere = [
      "react",
      "zustand",
      "ag-psd",
      "playwright-core",
      "pngjs",
      "node:fs",
      "node:path",
      "node:os",
      "node:crypto",
      "node:url",
      'require("fs")',
      'require("path")',
    ];
    for (const file of jsFiles) {
      const code = readFileSync(join(DIST_DIR, file), "utf-8");
      for (const token of forbiddenEverywhere) {
        expect(code, `${file} must not contain ${token}`).not.toContain(token);
      }
    }

    for (const entryFile of ["index.js", "drivers.js"]) {
      const code = readFileSync(join(DIST_DIR, entryFile), "utf-8");
      expect(code, `${entryFile} must lazily split MediaPipe`).not.toContain("@mediapipe/tasks-vision");
      expect(code, `${entryFile} must lazily split FilesetResolver`).not.toContain("FilesetResolver");
    }
  });

  it("exports working runtime, curve, atlas, asset URL resolver, and driver primitives from built ESM dist", async () => {
    const playerMod = await import("../dist/index.js");
    const driversMod = await import("../dist/drivers.js");

    expect(playerMod.SCHEMA_VERSION).toBe(SCHEMA_VERSION);
    expect(playerMod.evaluateCurve(0.5, "ease_in_out")).toBeCloseTo(0.5, 5);

    const resolved = playerMod.resolveRigAssetUrls(
      {
        assets: {
          head: { path: "assets/layers/head.png", width: 64, height: 64 },
          inline: { path: "data:image/png;base64,AA==", width: 1, height: 1 },
        },
      },
      "https://example.com/rig",
    );
    expect(resolved.head).toBe("https://example.com/rig/assets/layers/head.png");
    expect(resolved.inline).toBe("data:image/png;base64,AA==");

    const packed = playerMod.packTextureAtlas(
      [
        { id: "a", width: 32, height: 32 },
        { id: "b", width: 48, height: 24 },
      ],
      { maxSize: 256, padding: 2 },
    );
    expect(packed.pages.length).toBe(1);
    expect(packed.placements.a).toBeDefined();
    expect(packed.placements.b).toBeDefined();

    const rt = new playerMod.RigRuntime(
      {
        schemaVersion: SCHEMA_VERSION,
        meta: { name: "SDK Smoke", canvas: { width: 128, height: 128 } },
        assets: { a: { path: "a.png", width: 32, height: 32 } },
        parameters: [{ id: "ParamBreath", name: "Breath", min: 0, max: 1, default: 0 }],
        nodes: [
          {
            id: "body",
            type: "mesh",
            name: "Body",
            parentId: null,
            assetId: "a",
            position: [10, 10],
            pivot: [0.5, 0.5],
            rotation: 0,
            scale: [1, 1],
            zDepth: 0,
            drawOrder: 1,
            opacity: 1,
            visible: true,
            blendMode: "normal",
            meshSpec: { kind: "grid", cols: 2, rows: 2 },
          },
        ],
        keyforms: [],
        modifiers: [
          {
            id: "m_breath",
            type: "breath",
            enabled: true,
            bodyIds: ["body"],
            headIds: [],
            amplitudeY: 4,
            scaleAmp: 0.02,
            periodSec: 3,
          },
        ],
        physics: [],
        glue: [],
        presets: {},
      },
      playerMod.getBuiltinModifierPlugins(),
    );
    const frame = rt.step(0, { ParamBreath: 1 }, false);
    expect(frame.meshes).toHaveLength(1);
    expect(frame.meshes[0].bounds.y).toBeLessThan(10);

    const blender = new driversMod.DriverBlender();
    const mouse = new driversMod.MouseGazeDriver({ attachWindowListener: false });
    await mouse.connect();
    mouse.setNormalizedTarget(0.5, 0);
    blender.addDriver(mouse);
    const out = blender.step(0.1);
    expect(out.ParamAngleX).toBeGreaterThan(0);
    mouse.dispose();
  });
});
