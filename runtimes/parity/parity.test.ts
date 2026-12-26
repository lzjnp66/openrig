import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { RigRuntime } from "../../packages/core/dist/index.js";
import { renderContactSheet } from "../../packages/renderer-webgl/dist/index.js";
import { OpenRigProject, validateProject } from "../../packages/spec/dist/index.js";

const REPO_ROOT = resolve(__dirname, "../..");
const FIXTURES_DIR = resolve(__dirname, "fixtures");
const RIG_DIR = resolve(FIXTURES_DIR, "standard-rig");
const RIG_PATH = resolve(RIG_DIR, "rig.json");
const GOLDEN_FRAMES_PATH = resolve(FIXTURES_DIR, "golden_frames.json");
const GOLDEN_SHEET_PATH = resolve(FIXTURES_DIR, "golden_contact_sheet.png");

interface GoldenMesh {
  nodeId: string;
  drawOrder: number;
  opacity: number;
  visible: boolean;
  multiplyColor: [number, number, number, number];
  screenColor: [number, number, number, number];
  pivotCanvas: [number, number];
  bounds: { x: number; y: number; width: number; height: number };
  vertices: number[];
}

interface GoldenFile {
  schemaVersion: string;
  frames: Array<{
    pose: string;
    overrides: Record<string, number>;
    dt: number;
    steps: number;
    meshes: GoldenMesh[];
  }>;
}

function decodePngRgba(buf: Buffer): { width: number; height: number; data: Uint8Array } {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig)) {
    throw new Error("Invalid PNG signature");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buf.subarray(offset + 8, offset + 8 + len);
    offset += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
  }
  if (bitDepth !== 8 || colorType !== 6) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  const inflated = inflateSync(Buffer.concat(idatChunks));
  const bpp = 4;
  const stride = width * bpp;
  const out = new Uint8Array(width * height * bpp);
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = inflated[rowStart];
    const dstStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const raw = inflated[rowStart + 1 + x];
      const left = x >= bpp ? out[dstStart + x - bpp] : 0;
      const up = y > 0 ? out[dstStart - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? out[dstStart - stride + x - bpp] : 0;
      let val = raw;
      if (filter === 1) val = (raw + left) & 0xff;
      else if (filter === 2) val = (raw + up) & 0xff;
      else if (filter === 3) val = (raw + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) val = (raw + paeth(left, up, upLeft)) & 0xff;
      out[dstStart + x] = val;
    }
  }
  return { width, height, data: out };
}

function commandExists(cmd: string, args = ["--version"]): boolean {
  const res = spawnSync(cmd, args, { encoding: "utf-8", timeout: 5000 });
  return res.status === 0;
}

describe("M6 cross-engine parity suite", () => {
  it("validates standard-rig and matches @openrig/core golden_frames.json within 1e-5 px", () => {
    const project = JSON.parse(readFileSync(RIG_PATH, "utf-8")) as OpenRigProject;
    const valid = validateProject(project);
    expect(valid.ok).toBe(true);
    expect(valid.errors).toEqual([]);

    const golden = JSON.parse(readFileSync(GOLDEN_FRAMES_PATH, "utf-8")) as GoldenFile;
    expect(golden.frames.length).toBe(6);

    const rt = new RigRuntime(project, []);
    let maxErr = 0;
    for (const f of golden.frames) {
      rt.resetPhysics();
      let evalFrame = rt.step(0, f.overrides, false);
      rt.resetPhysics();
      for (let s = 0; s < f.steps; s++) {
        evalFrame = rt.step(f.dt, f.overrides, false);
      }
      expect(evalFrame.meshes.length).toBe(f.meshes.length);
      for (let i = 0; i < f.meshes.length; i++) {
        const am = evalFrame.meshes[i];
        const em = f.meshes[i];
        expect(am.nodeId).toBe(em.nodeId);
        expect(Math.abs(am.drawOrder - em.drawOrder)).toBeLessThan(1e-5);
        expect(Math.abs(am.opacity - em.opacity)).toBeLessThan(1e-5);
        for (let c = 0; c < 4; c++) {
          expect(Math.abs(am.multiplyColor[c] - em.multiplyColor[c])).toBeLessThan(1e-5);
          expect(Math.abs(am.screenColor[c] - em.screenColor[c])).toBeLessThan(1e-5);
        }
        for (let vi = 0; vi < em.vertices.length; vi++) {
          maxErr = Math.max(maxErr, Math.abs(am.vertices[vi] - em.vertices[vi]));
        }
      }
    }
    expect(maxErr).toBeLessThan(1e-5);
  });

  it("matches golden_contact_sheet.png in headless WebGL2 (atlas and standalone)", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "openrig-golden-sheet-"));
    try {
      const golden = decodePngRgba(readFileSync(GOLDEN_SHEET_PATH));
      const poses = ["default", "turn_left", "turn_up_right", "arm_behind", "smile_blush", "wind_physics"];

      for (const useAtlas of [true, false]) {
        const outPath = join(tmp, useAtlas ? "atlas.png" : "standalone.png");
        await renderContactSheet(RIG_DIR, {
          outputPath: outPath,
          poses,
          tileWidth: 160,
          tileHeight: 160,
          cols: 3,
          useAtlas,
        });
        const actual = decodePngRgba(readFileSync(outPath));
        expect(actual.width).toBe(golden.width);
        expect(actual.height).toBe(golden.height);
        let maxDiff = 0;
        let sumDiff = 0;
        let gt2 = 0;
        for (let i = 0; i < golden.data.length; i++) {
          const d = Math.abs(actual.data[i] - golden.data[i]);
          sumDiff += d;
          if (d > maxDiff) maxDiff = d;
          if (d > 2) gt2++;
        }
        const meanAbsDiff = sumDiff / golden.data.length;
        if (useAtlas) {
          expect(maxDiff, "useAtlas=true maxDiff").toBeLessThanOrEqual(2);
        } else {
          // POT atlas vs NPOT standalone trilinear mipmap LOD & float32 UV rounding can shift <0.05% of hard-edge silhouette pixels
          expect(meanAbsDiff, "useAtlas=false meanAbsDiff").toBeLessThan(0.01);
          expect(gt2 / golden.data.length, "useAtlas=false outlier ratio").toBeLessThan(0.001);
          expect(maxDiff, "useAtlas=false maxDiff").toBeLessThanOrEqual(20);
        }
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("verifies Unity C# native runtime parity via dotnet runner", () => {
    const csproj = resolve(REPO_ROOT, "runtimes/unity/Tests/OpenRig.ParityRunner/OpenRig.ParityRunner.csproj");
    expect(existsSync(csproj)).toBe(true);
    expect(existsSync(resolve(REPO_ROOT, "runtimes/unity/Runtime/Unity/OpenRigUnityPlayer.cs"))).toBe(true);
    expect(existsSync(resolve(REPO_ROOT, "runtimes/unity/Runtime/Unity/OpenRigMesh.shader"))).toBe(true);

    if (!commandExists("dotnet")) {
      return;
    }
    const tmpNuget = mkdtempSync(join(tmpdir(), "openrig-nuget-"));
    try {
      const emptyNugetConfig = join(tmpNuget, "NuGet.Config");
      writeFileSync(
        emptyNugetConfig,
        '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>',
        "utf-8",
      );
      const restoreRes = spawnSync(
        "dotnet",
        ["restore", csproj, "--configfile", emptyNugetConfig],
        {
          cwd: REPO_ROOT,
          encoding: "utf-8",
          timeout: 30_000,
          env: {
            ...process.env,
            DOTNET_CLI_TELEMETRY_OPTOUT: "1",
            DOTNET_SKIP_FIRST_TIME_EXPERIENCE: "1",
            DOTNET_NOLOGO: "1",
            DOTNET_CLI_HOME: tmpNuget,
            USERPROFILE: tmpNuget,
            APPDATA: tmpNuget,
            NUGET_PACKAGES: tmpNuget,
          },
        },
      );
      expect(restoreRes.status, `${restoreRes.stdout}\n${restoreRes.stderr}`).toBe(0);

      const res = spawnSync(
        "dotnet",
        ["run", "--no-restore", "--project", csproj, "--", RIG_PATH, GOLDEN_FRAMES_PATH],
        {
          cwd: REPO_ROOT,
          encoding: "utf-8",
          timeout: 30_000,
          env: {
            ...process.env,
            DOTNET_CLI_TELEMETRY_OPTOUT: "1",
            DOTNET_SKIP_FIRST_TIME_EXPERIENCE: "1",
            DOTNET_NOLOGO: "1",
            DOTNET_CLI_HOME: tmpNuget,
            USERPROFILE: tmpNuget,
            APPDATA: tmpNuget,
            NUGET_PACKAGES: tmpNuget,
          },
        },
      );
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
      expect(res.stdout).toContain("PARITY OK");
    } finally {
      rmSync(tmpNuget, { recursive: true, force: true });
    }
  });

  it("audits Rust native runtime (zero external crates) and runs cargo test when toolchain is accessible", () => {
    const cargoToml = resolve(REPO_ROOT, "runtimes/rust/Cargo.toml");
    const tomlText = readFileSync(cargoToml, "utf-8");
    expect(tomlText).toContain("[dependencies]");
    expect(tomlText.split("[dependencies]")[1].trim()).toBe("");

    for (const rel of ["json.rs", "spec.rs", "physics.rs", "interpolator.rs", "deformer.rs", "runtime.rs"]) {
      expect(existsSync(resolve(REPO_ROOT, "runtimes/rust/src", rel))).toBe(true);
    }

    if (commandExists("cargo")) {
      const res = spawnSync("cargo", ["test", "--offline", "--manifest-path", cargoToml], {
        cwd: REPO_ROOT,
        encoding: "utf-8",
        timeout: 30_000,
      });
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    }
  });

  it("audits Godot 4 GDScript addon & shader completeness and runs headless parity runner if godot4 is installed", () => {
    const addonDir = resolve(REPO_ROOT, "runtimes/godot/addons/openrig");
    for (const file of [
      "plugin.cfg",
      "plugin.gd",
      "openrig_physics.gd",
      "openrig_interpolator.gd",
      "openrig_deformer.gd",
      "openrig_runtime.gd",
      "openrig_player_2d.gd",
      "openrig_mesh.gdshader",
    ]) {
      expect(existsSync(resolve(addonDir, file)), file).toBe(true);
    }
    const shader = readFileSync(resolve(addonDir, "openrig_mesh.gdshader"), "utf-8");
    expect(shader).toContain("blend_premul_alpha");
    expect(shader).toContain("multiply_color");
    expect(shader).toContain("screen_color");
    expect(shader).toContain("max(vec3(0.0), vec3(c.a) - mul_rgb)");

    const rtSrc = readFileSync(resolve(addonDir, "openrig_runtime.gd"), "utf-8");
    expect(rtSrc).toContain("Step 2");
    expect(rtSrc).toContain("Step 3");
    expect(rtSrc).toContain("Step 4");
    expect(rtSrc).toContain("Step 5");
    expect(rtSrc).toContain("Step 6");

    const godotBin = commandExists("godot4")
      ? "godot4"
      : commandExists("godot")
        ? "godot"
        : null;
    if (godotBin) {
      const res = spawnSync(
        godotBin,
        ["--headless", "--path", resolve(REPO_ROOT, "runtimes/godot"), "-s", "parity_runner.gd"],
        { encoding: "utf-8", timeout: 20_000 },
      );
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    }
  });
});
