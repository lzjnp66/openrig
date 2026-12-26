import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { EvaluatedFrame, EvaluatedMesh } from "@openrig/core";
import { OpenRigProject, SCHEMA_VERSION } from "@openrig/spec";
import {
  applyPremultipliedTint,
  BROWSER_CANDIDATES,
  DEFAULT_POSES,
  escapeEmbeddedJson,
  exportStandalonePlayer,
  findHostBrowserExecutable,
  FRAG_MESH_SRC,
  packTextureAtlas,
  planRenderBatches,
  remapUvsToAtlas,
  renderPoseFrame,
  resolveContactSheetPoses,
  resolvePoseParams,
  WebGL2RigRenderer,
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeTestProject(overrides?: Partial<OpenRigProject>): OpenRigProject {
  return {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      name: "Test Character",
      canvas: { width: 512, height: 512 },
    },
    assets: {
      head: { path: "assets/layers/head.png", width: 64, height: 64 },
    },
    parameters: [
      { id: "ParamAngleX", name: "Angle X", min: -30, max: 30, default: 0 },
      { id: "ParamMouthOpenY", name: "Mouth Open", min: 0, max: 1, default: 0 },
      { id: "ParamMouthForm", name: "Mouth Form", min: -1, max: 1, default: 0 },
    ],
    nodes: [],
    keyforms: [],
    modifiers: [],
    physics: [],
    glue: [],
    presets: {
      default: {},
      smile: { ParamMouthForm: 1, ParamMouthOpenY: 0.25 },
      look_left: { ParamAngleX: -25 },
    },
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("@openrig/renderer-webgl", () => {
  it("exports standalone player with preset pills, idle/tracking toggle, reset pose, and transparent HUD hiding", () => {
    const projectDir = makeTempDir("openrig-proj-");
    const outDir = makeTempDir("openrig-out-");
    mkdirSync(join(projectDir, "assets", "layers"), { recursive: true });
    // Minimal 1x1 PNG stub file
    writeFileSync(
      join(projectDir, "assets", "layers", "head.png"),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
        "base64",
      ),
    );

    const project = makeTestProject();
    writeFileSync(join(projectDir, "rig.json"), JSON.stringify(project, null, 2), "utf-8");

    const result = exportStandalonePlayer(projectDir, outDir);
    expect(result.files).toEqual(["index.html", "player.js", "rig.json", "assets/"]);
    expect(existsSync(join(outDir, "index.html"))).toBe(true);
    expect(existsSync(join(outDir, "player.js"))).toBe(true);
    expect(existsSync(join(outDir, "rig.json"))).toBe(true);
    expect(existsSync(join(outDir, "assets", "layers", "head.png"))).toBe(true);

    const html = readFileSync(join(outDir, "index.html"), "utf-8");
    const bundle = readFileSync(join(outDir, "player.js"), "utf-8");

    // HUD controls & transparent mode rule
    expect(html).toContain('id="hud"');
    expect(html).toContain("body.transparent #hud { display: none; }");
    expect(html).toContain('id="toggle-webcam"');
    expect(html).toContain('id="toggle-mic"');
    expect(html).toContain("setWebcamTracking");
    expect(html).toContain("setMicLipSync");
    expect(html).toContain("待机/跟随");
    expect(html).toContain("重置姿态");

    // Preset quick-switch pills generated from Object.keys(project.presets)
    expect(html).toContain('data-preset="default"');
    expect(html).toContain('data-preset="smile"');
    expect(html).toContain('data-preset="look_left"');

    // Wired to setPose on live loop handle
    expect(html).toContain("loop.setPose(");
    expect(html).toContain("loop.setPose(null)");
    expect(bundle).toContain("setPose");
  });

  it("escapes '<' as '\\u003c' in embedded JSON payloads and escapes HTML tags in markup", () => {
    const escaped = escapeEmbeddedJson({ evil: "</script><script>alert(1)</script>" });
    expect(escaped).not.toContain("</script>");
    expect(escaped).toContain("\\u003c/script>");

    const projectDir = makeTempDir("openrig-xss-proj-");
    const outDir = makeTempDir("openrig-xss-out-");
    const project = makeTestProject({
      meta: { name: "<script>alert(1)</script>", canvas: { width: 512, height: 512 } },
      assets: {
        head: { path: "assets/layers/</script>.png", width: 64, height: 64 },
      },
      presets: {
        "</script><img src=x>": { ParamAngleX: 15 },
      },
    });
    writeFileSync(join(projectDir, "rig.json"), JSON.stringify(project), "utf-8");

    exportStandalonePlayer(projectDir, outDir);
    const html = readFileSync(join(outDir, "index.html"), "utf-8");

    expect(html).toContain("\\u003c/script>.png");
    expect(html).toContain("\\u003c/script>\\u003cimg src=x>");
    expect(html).toContain("<title>&lt;script&gt;alert(1)&lt;/script&gt; — OpenRig 播放器</title>");
    expect(html).not.toContain("<img src=x>");
  });

  it("resolves cross-platform host browser candidates (Windows, macOS, Linux, and OPENRIG_BROWSER_PATH)", () => {
    expect(BROWSER_CANDIDATES).toContain("/usr/bin/google-chrome");
    expect(BROWSER_CANDIDATES).toContain("/usr/bin/chromium");
    expect(BROWSER_CANDIDATES).toContain("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    expect(BROWSER_CANDIDATES).toContain("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");

    const fromEnv = findHostBrowserExecutable(
      (p) => p === "/custom/chromium-bin",
      { OPENRIG_BROWSER_PATH: "/custom/chromium-bin" },
    );
    expect(fromEnv).toBe("/custom/chromium-bin");

    const macChrome = findHostBrowserExecutable(
      (p) => p === "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      {},
    );
    expect(macChrome).toBe("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");

    const linuxChromium = findHostBrowserExecutable((p) => p === "/usr/bin/chromium-browser", {});
    expect(linuxChromium).toBe("/usr/bin/chromium-browser");

    expect(() => findHostBrowserExecutable(() => false, {})).toThrow(
      /No host Chrome\/Edge executable found/,
    );
  });

  it("defaults contact sheet poses to Object.keys(poseOverrides) when poses omitted and merges preset + overrides", () => {
    const project = makeTestProject();

    expect(resolveContactSheetPoses({})).toEqual(DEFAULT_POSES);
    expect(
      resolveContactSheetPoses({
        poseOverrides: {
          smile: { ParamMouthOpenY: 0.8 },
          custom_pose: { ParamAngleX: 12 },
        },
      }),
    ).toEqual(["smile", "custom_pose"]);
    expect(
      resolveContactSheetPoses({
        poses: ["default", "smile"],
        poseOverrides: { custom_pose: { ParamAngleX: 12 } },
      }),
    ).toEqual(["default", "smile"]);

    expect(
      resolvePoseParams(project, "smile", {
        smile: { ParamMouthOpenY: 0.9, ParamAngleX: 10 },
      }),
    ).toEqual({
      ParamMouthForm: 1,
      ParamMouthOpenY: 0.9,
      ParamAngleX: 10,
    });

    expect(
      resolvePoseParams(project, "ad_hoc", {
        ad_hoc: { ParamAngleX: -15 },
      }),
    ).toEqual({
      ParamAngleX: -15,
    });
  });

  it("exports standalone player in single-file mode (directory and .html path) without external fetches", () => {
    const projectDir = makeTempDir("openrig-sf-proj-");
    const outDir = makeTempDir("openrig-sf-out-");
    mkdirSync(join(projectDir, "assets", "layers"), { recursive: true });
    writeFileSync(
      join(projectDir, "assets", "layers", "head.png"),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
        "base64",
      ),
    );
    writeFileSync(join(projectDir, "rig.json"), JSON.stringify(makeTestProject(), null, 2), "utf-8");

    const dirResult = exportStandalonePlayer(projectDir, outDir, { singleFile: true });
    expect(dirResult.files).toEqual(["index.html"]);
    expect(existsSync(join(outDir, "index.html"))).toBe(true);
    expect(existsSync(join(outDir, "player.js"))).toBe(false);
    expect(existsSync(join(outDir, "rig.json"))).toBe(false);
    expect(existsSync(join(outDir, "assets"))).toBe(false);

    const html = readFileSync(join(outDir, "index.html"), "utf-8");
    expect(html).not.toContain('fetch("./rig.json")');
    expect(html).not.toContain('<script src="./player.js">');
    expect(html).toContain("data:image/png;base64,");
    expect(html).toContain("OpenRigPlayer");
    expect(html).toContain('id="hud"');
    expect(html).toContain('id="toggle-webcam"');
    expect(html).toContain('id="toggle-mic"');
    expect(html).toContain("setWebcamTracking");
    expect(html).toContain("setMicLipSync");
    expect(html).toContain("body.transparent #hud { display: none; }");
    expect(html).toContain('data-preset="default"');
    expect(html).toContain('data-preset="smile"');
    expect(html).toContain("loop.setPose(");

    const customHtmlPath = join(outDir, "custom-player.html");
    const fileResult = exportStandalonePlayer(projectDir, customHtmlPath, { singleFile: true });
    expect(fileResult.outputDir).toBe(outDir);
    expect(fileResult.files).toEqual(["custom-player.html"]);
    expect(existsSync(customHtmlPath)).toBe(true);
  });

  it("escapes embedded payloads and script closing tags in single-file mode", () => {
    const projectDir = makeTempDir("openrig-sf-xss-proj-");
    const outDir = makeTempDir("openrig-sf-xss-out-");
    mkdirSync(join(projectDir, "assets", "layers"), { recursive: true });
    writeFileSync(
      join(projectDir, "assets", "layers", "head.png"),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
        "base64",
      ),
    );
    const project = makeTestProject({
      meta: { name: "</script><script>alert(1)</script>", canvas: { width: 512, height: 512 } },
      presets: {
        "</script><img src=x>": { ParamAngleX: 15 },
      },
    });
    writeFileSync(join(projectDir, "rig.json"), JSON.stringify(project), "utf-8");

    exportStandalonePlayer(projectDir, outDir, { singleFile: true });
    const html = readFileSync(join(outDir, "index.html"), "utf-8");
    expect(html).toContain("\\u003c/script>\\u003cscript>alert(1)\\u003c/script>");
    expect(html).toContain("\\u003c/script>\\u003cimg src=x>");
    expect(html).toContain("<title>&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt; — OpenRig 播放器</title>");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x>");
  });

  it("rejects missing or escaping asset paths in single-file mode", () => {
    const projectDir = makeTempDir("openrig-sf-err-proj-");
    const outDir = makeTempDir("openrig-sf-err-out-");

    const missingProject = makeTestProject();
    writeFileSync(join(projectDir, "rig.json"), JSON.stringify(missingProject), "utf-8");
    expect(() => exportStandalonePlayer(projectDir, outDir, { singleFile: true })).toThrow(/Missing asset/);

    const escapeProject = makeTestProject({
      assets: {
        head: { path: "../outside.png", width: 64, height: 64 },
      },
    });
    writeFileSync(join(projectDir, "rig.json"), JSON.stringify(escapeProject), "utf-8");
    expect(() => exportStandalonePlayer(projectDir, outDir, { singleFile: true })).toThrow(
      /escapes project directory/,
    );
  });

  it("exports renderPoseFrame helper", () => {
    expect(typeof renderPoseFrame).toBe("function");
  });

  it("packs multi-page MaxRects atlases deterministically without overlap and remaps UVs non-destructively", () => {
    const rects = Array.from({ length: 20 }, (_, i) => ({
      id: `part_${i}`,
      width: 20 + ((i * 17) % 45),
      height: 16 + ((i * 23) % 40),
    }));
    const r1 = packTextureAtlas(rects, { maxSize: 256, padding: 2, powerOfTwo: true });
    const r2 = packTextureAtlas([...rects].reverse(), { maxSize: 256, padding: 2, powerOfTwo: true });

    expect(r1).toEqual(r2);
    expect(r1.oversized).toEqual([]);
    expect(r1.pages.length).toBeGreaterThanOrEqual(1);
    expect(Object.keys(r1.placements)).toHaveLength(20);

    for (const page of r1.pages) {
      // Power-of-two dimensions within maxSize
      expect(page.width & (page.width - 1)).toBe(0);
      expect(page.height & (page.height - 1)).toBe(0);
      expect(page.width).toBeLessThanOrEqual(256);
      expect(page.height).toBeLessThanOrEqual(256);

      for (let i = 0; i < page.placements.length; i++) {
        const a = page.placements[i];
        expect(a.x - r1.padding).toBeGreaterThanOrEqual(0);
        expect(a.y - r1.padding).toBeGreaterThanOrEqual(0);
        expect(a.x + a.width + r1.padding).toBeLessThanOrEqual(page.width);
        expect(a.y + a.height + r1.padding).toBeLessThanOrEqual(page.height);
        expect(a.u0).toBeCloseTo(a.x / page.width, 6);
        expect(a.v0).toBeCloseTo(a.y / page.height, 6);
        expect(a.u1).toBeCloseTo((a.x + a.width) / page.width, 6);
        expect(a.v1).toBeCloseTo((a.y + a.height) / page.height, 6);

        for (let j = i + 1; j < page.placements.length; j++) {
          const b = page.placements[j];
          const noOverlap =
            a.x + a.width + r1.padding <= b.x - r1.padding ||
            b.x + b.width + r1.padding <= a.x - r1.padding ||
            a.y + a.height + r1.padding <= b.y - r1.padding ||
            b.y + b.height + r1.padding <= a.y - r1.padding;
          expect(noOverlap, `overlap between ${a.id} and ${b.id} on page ${page.index}`).toBe(true);
        }
      }
    }

    // Force multi-page spill + oversized fallback
    const multi = packTextureAtlas(
      [
        { id: "a", width: 80, height: 80 },
        { id: "b", width: 80, height: 80 },
        { id: "c", width: 80, height: 80 },
        { id: "huge", width: 200, height: 64 },
      ],
      { maxSize: 128, padding: 2, powerOfTwo: true },
    );
    expect(multi.oversized).toEqual(["huge"]);
    expect(multi.pages.length).toBeGreaterThanOrEqual(2);
    expect(multi.placements.huge).toBeUndefined();

    // UV remapping preserves original Float32Array
    const sample = multi.placements.a;
    const origUv = new Float32Array([0, 0, 1, 0, 0.5, 0.5, 1, 1]);
    const origCopy = new Float32Array(origUv);
    const remapped = remapUvsToAtlas(origUv, sample);
    expect(Array.from(origUv)).toEqual(Array.from(origCopy));
    expect(remapped[0]).toBeCloseTo(sample.u0, 6);
    expect(remapped[1]).toBeCloseTo(sample.v0, 6);
    expect(remapped[2]).toBeCloseTo(sample.u1, 6);
    expect(remapped[3]).toBeCloseTo(sample.v0, 6);
    expect(remapped[4]).toBeCloseTo((sample.u0 + sample.u1) * 0.5, 6);
    expect(remapped[5]).toBeCloseTo((sample.v0 + sample.v1) * 0.5, 6);
    expect(remapped[6]).toBeCloseTo(sample.u1, 6);
    expect(remapped[7]).toBeCloseTo(sample.v1, 6);
  });

  it("exposes premultiplied-alpha safe multiply/screen uniforms and exact zero-regression tint math", () => {
    expect(FRAG_MESH_SRC).toContain("uniform vec4 u_multiplyColor;");
    expect(FRAG_MESH_SRC).toContain("uniform vec4 u_screenColor;");

    // Default tint leaves opaque, semi-transparent, and transparent premul pixels bit-identical
    const samples: Array<[number, number, number, number]> = [
      [0.8, 0.5, 0.2, 1.0],
      [0.4, 0.2, 0.1, 0.5],
      [0, 0, 0, 0],
    ];
    for (const s of samples) {
      const out = applyPremultipliedTint(s, [1, 1, 1, 1], [0, 0, 0, 0], 0.75, 0.6);
      expect(out[0]).toBeCloseTo(s[0] * 0.45, 7);
      expect(out[1]).toBeCloseTo(s[1] * 0.45, 7);
      expect(out[2]).toBeCloseTo(s[2] * 0.45, 7);
      expect(out[3]).toBeCloseTo(s[3] * 0.45, 7);
    }

    // Darken via multiply
    const mulOut = applyPremultipliedTint([0.8, 0.6, 0.4, 1], [0.5, 0.5, 1, 1], [0, 0, 0, 0]);
    expect(mulOut[0]).toBeCloseTo(0.4, 6);
    expect(mulOut[1]).toBeCloseTo(0.3, 6);
    expect(mulOut[2]).toBeCloseTo(0.4, 6);
    expect(mulOut[3]).toBeCloseTo(1, 6);

    // Blush screen on semi-transparent pixel: a=0.5, c.r=0.2, sr=0.6 -> 0.2 + 0.6*(0.5 - 0.2) = 0.38
    const scrOut = applyPremultipliedTint([0.2, 0.1, 0.1, 0.5], [1, 1, 1, 1], [0.6, 0.2, 0, 0]);
    expect(scrOut[0]).toBeCloseTo(0.38, 6);
    expect(scrOut[1]).toBeCloseTo(0.18, 6);
    expect(scrOut[2]).toBeCloseTo(0.1, 6);
    expect(scrOut[3]).toBeCloseTo(0.5, 6);

    // Transparent pixel stays strictly zero even under full white screenColor
    const zeroOut = applyPremultipliedTint([0, 0, 0, 0], [0.5, 0.5, 0.5, 1], [1, 1, 1, 1]);
    expect(zeroOut).toEqual([0, 0, 0, 0]);
  });

  it("batches adjacent layers with shared atlas state and reuses FBO mask passes in WebGL2RigRenderer", () => {
    // Batch planner keeps drawOrder and breaks on state changes
    const planned = planRenderBatches([
      {
        id: "m0",
        textureKey: "atlas:0",
        blendMode: "normal",
        maskKey: "",
        maskTargetIds: [],
        invertMask: false,
        opacity: 1,
        multiplyColor: [1, 1, 1, 1],
        screenColor: [0, 0, 0, 0],
        vertexCount: 4,
      },
      {
        id: "m1",
        textureKey: "atlas:0",
        blendMode: "normal",
        maskKey: "",
        maskTargetIds: [],
        invertMask: false,
        opacity: 1,
        multiplyColor: [1, 1, 1, 1],
        screenColor: [0, 0, 0, 0],
        vertexCount: 4,
      },
      {
        id: "m2",
        textureKey: "atlas:0",
        blendMode: "multiply",
        maskKey: "",
        maskTargetIds: [],
        invertMask: false,
        opacity: 1,
        multiplyColor: [1, 1, 1, 1],
        screenColor: [0, 0, 0, 0],
        vertexCount: 4,
      },
    ]);
    expect(planned).toHaveLength(2);
    expect(planned[0].itemIndices).toEqual([0, 1]);
    expect(planned[1].itemIndices).toEqual([2]);

    // Mock WebGL2 context verifying draw call reduction, mipmaps, bufferSubData reuse, and mask reuse
    let nextObjId = 1;
    let drawCalls = 0;
    let bufferDataCalls = 0;
    let bufferSubDataCalls = 0;
    let generateMipmapCalls = 0;
    const texParams: Array<[number, number]> = [];
    const capturedContextOpts: Array<WebGLContextAttributes | undefined> = [];
    const mockGl = {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      COMPILE_STATUS: 3,
      LINK_STATUS: 4,
      ARRAY_BUFFER: 5,
      ELEMENT_ARRAY_BUFFER: 6,
      DYNAMIC_DRAW: 7,
      TEXTURE_2D: 8,
      TEXTURE0: 9,
      TEXTURE1: 10,
      RGBA: 11,
      UNSIGNED_BYTE: 12,
      LINEAR: 13,
      CLAMP_TO_EDGE: 14,
      TEXTURE_MIN_FILTER: 15,
      TEXTURE_MAG_FILTER: 16,
      TEXTURE_WRAP_S: 17,
      TEXTURE_WRAP_T: 18,
      FRAMEBUFFER: 19,
      COLOR_ATTACHMENT0: 20,
      COLOR_BUFFER_BIT: 21,
      BLEND: 22,
      ONE: 23,
      ONE_MINUS_SRC_ALPHA: 24,
      ONE_MINUS_SRC_COLOR: 25,
      DST_COLOR: 26,
      TRIANGLES: 27,
      UNSIGNED_SHORT: 28,
      UNPACK_PREMULTIPLY_ALPHA_WEBGL: 29,
      MAX_TEXTURE_SIZE: 30,
      LINEAR_MIPMAP_LINEAR: 31,
      TEXTURE_MAX_LEVEL: 32,
      canvas: { width: 128, height: 128 },
      getExtension: (name: string) =>
        name === "EXT_texture_filter_anisotropic"
          ? {
              TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe,
              MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff,
            }
          : null,
      createShader: () => ({ id: nextObjId++ }),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      getShaderInfoLog: () => "",
      deleteShader: () => {},
      createProgram: () => ({ id: nextObjId++ }),
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      getProgramInfoLog: () => "",
      deleteProgram: () => {},
      createVertexArray: () => ({ id: nextObjId++ }),
      deleteVertexArray: () => {},
      bindVertexArray: () => {},
      createBuffer: () => ({ id: nextObjId++ }),
      deleteBuffer: () => {},
      bindBuffer: () => {},
      bufferData: () => {
        bufferDataCalls++;
      },
      bufferSubData: () => {
        bufferSubDataCalls++;
      },
      getAttribLocation: () => 0,
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      getUniformLocation: (_prog: unknown, name: string) => ({ name }),
      createFramebuffer: () => ({ id: nextObjId++ }),
      deleteFramebuffer: () => {},
      bindFramebuffer: () => {},
      framebufferTexture2D: () => {},
      createTexture: () => ({ id: nextObjId++ }),
      deleteTexture: () => {},
      bindTexture: () => {},
      pixelStorei: () => {},
      texImage2D: () => {},
      texSubImage2D: () => {},
      texParameteri: (_target: number, pname: number, param: number) => {
        texParams.push([pname, param]);
      },
      texParameterf: () => {},
      generateMipmap: () => {
        generateMipmapCalls++;
      },
      getParameter: (p: number) => (p === 30 ? 2048 : p === 0x84ff ? 8 : 0),
      viewport: () => {},
      clearColor: () => {},
      clear: () => {},
      useProgram: () => {},
      enable: () => {},
      blendFunc: () => {},
      activeTexture: () => {},
      uniform1i: () => {},
      uniform1f: () => {},
      uniform2f: () => {},
      uniform4f: () => {},
      drawElements: () => {
        drawCalls++;
      },
    };
    const mockCanvas = {
      width: 128,
      height: 128,
      getContext: (_id: string, opts?: WebGLContextAttributes) => {
        capturedContextOpts.push(opts);
        return mockGl;
      },
    } as unknown as HTMLCanvasElement;

    const makeMesh = (id: string, drawOrder: number, clipTo?: { targetIds: string[]; inverted?: boolean }): EvaluatedMesh => ({
      nodeId: id,
      name: id,
      assetId: id,
      drawOrder,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      multiplyColor: [1, 1, 1, 1],
      screenColor: [0, 0, 0, 0],
      clipTo,
      vertices: new Float32Array([0, 0, 10, 0, 0, 10, 10, 10]),
      uvs: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
      indices: new Uint16Array([0, 1, 2, 1, 3, 2]),
      pivotCanvas: [5, 5],
      bounds: { x: 0, y: 0, width: 10, height: 10 },
    });

    const sources: Record<string, TexImageSource> = {};
    const tenMeshes: EvaluatedMesh[] = [];
    for (let i = 0; i < 10; i++) {
      const id = `layer_${i}`;
      sources[id] = { width: 16, height: 16 } as unknown as TexImageSource;
      tenMeshes.push(makeMesh(id, i));
    }
    const frame10: EvaluatedFrame = {
      width: 128,
      height: 128,
      params: {},
      meshes: tenMeshes,
      debugWarps: [],
    };

    const renderer = new WebGL2RigRenderer(mockCanvas);
    expect(capturedContextOpts[0]?.preserveDrawingBuffer).toBe(false);

    const preserveRenderer = new WebGL2RigRenderer(mockCanvas, { preserveDrawingBuffer: true });
    expect(capturedContextOpts[1]?.preserveDrawingBuffer).toBe(true);
    preserveRenderer.dispose();

    // Standalone: 10 draw calls (mipmaps disabled check)
    texParams.length = 0;
    generateMipmapCalls = 0;
    renderer.uploadTextures(sources, { useAtlas: false, mipmaps: false });
    expect(generateMipmapCalls).toBe(0);
    expect(texParams).toContainEqual([15, 13]);
    drawCalls = 0;
    renderer.render(frame10);
    const standaloneStats = renderer.getLastFrameStats();
    expect(standaloneStats.atlasPages).toBe(0);
    expect(standaloneStats.mainDrawCalls).toBe(10);
    expect(drawCalls).toBe(10);

    // Atlas: 10 adjacent same-state layers merge into 1 draw call + clamped trilinear mipmaps
    texParams.length = 0;
    generateMipmapCalls = 0;
    renderer.uploadTextures(sources, { useAtlas: true });
    expect(generateMipmapCalls).toBe(1);
    expect(texParams).toContainEqual([15, 31]);
    const maxLevelParam = texParams.find(([p]) => p === 32);
    expect(maxLevelParam).toBeDefined();
    expect(maxLevelParam![1]).toBeLessThanOrEqual(3);

    drawCalls = 0;
    bufferDataCalls = 0;
    bufferSubDataCalls = 0;
    renderer.render(frame10);
    const atlasStats = renderer.getLastFrameStats();
    expect(atlasStats.atlasPages).toBe(1);
    expect(atlasStats.mainDrawCalls).toBe(1);
    expect(drawCalls).toBe(1);

    // Second render reuses GPU VBOs via bufferSubData with zero bufferData reallocations
    bufferDataCalls = 0;
    bufferSubDataCalls = 0;
    renderer.render(frame10);
    expect(bufferDataCalls).toBe(0);
    expect(bufferSubDataCalls).toBeGreaterThanOrEqual(3);

    // Mask pass reuse: two masked layers sharing targetIds=["layer_0"] run only 1 mask pass
    const maskedFrame: EvaluatedFrame = {
      width: 128,
      height: 128,
      params: {},
      meshes: [
        tenMeshes[0],
        makeMesh("layer_1", 10, { targetIds: ["layer_0"], inverted: false }),
        makeMesh("layer_2", 11, { targetIds: ["layer_0"], inverted: true }),
      ],
      debugWarps: [],
    };
    drawCalls = 0;
    renderer.render(maskedFrame);
    const maskedStats = renderer.getLastFrameStats();
    expect(maskedStats.maskPasses).toBe(1);
    expect(maskedStats.mainDrawCalls).toBe(3);

    renderer.dispose();
  });

  it("matches standalone vs atlas FBO clipTo pixels and verifies premultiplied tint output in headless WebGL2", async () => {
    let browserExe: string | null = null;
    try {
      browserExe = findHostBrowserExecutable();
    } catch {
      browserExe = null;
    }
    if (!browserExe) return;

    const crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
    const crc32 = (buf: Buffer): number => {
      let c = 0xffffffff;
      for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const makeChunk = (type: string, data: Buffer): Buffer => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      const t = Buffer.from(type, "ascii");
      const crcBuf = Buffer.alloc(4);
      crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
      return Buffer.concat([len, t, data, crcBuf]);
    };
    const encodeRgbaPng = (w: number, h: number, rgba: Uint8Array): Buffer => {
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(w, 0);
      ihdr.writeUInt32BE(h, 4);
      ihdr[8] = 8;
      ihdr[9] = 6;
      const raw = Buffer.alloc((w * 4 + 1) * h);
      for (let y = 0; y < h; y++) {
        const rowStart = y * (w * 4 + 1);
        raw[rowStart] = 0;
        raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), rowStart + 1);
      }
      return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        makeChunk("IHDR", ihdr),
        makeChunk("IDAT", deflateSync(raw)),
        makeChunk("IEND", Buffer.alloc(0)),
      ]);
    };
    const decodeRgbaPng = (buf: Buffer): { width: number; height: number; data: Uint8Array } => {
      let offset = 8;
      let width = 0;
      let height = 0;
      const idats: Buffer[] = [];
      while (offset < buf.length) {
        const length = buf.readUInt32BE(offset);
        const type = buf.toString("ascii", offset + 4, offset + 8);
        const data = buf.subarray(offset + 8, offset + 8 + length);
        if (type === "IHDR") {
          width = data.readUInt32BE(0);
          height = data.readUInt32BE(4);
        } else if (type === "IDAT") {
          idats.push(data);
        } else if (type === "IEND") {
          break;
        }
        offset += 12 + length;
      }
      const raw = inflateSync(Buffer.concat(idats));
      const stride = width * 4;
      const out = new Uint8Array(stride * height);
      const paeth = (a: number, b: number, c: number): number => {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      };
      for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)];
        const srcRow = y * (stride + 1) + 1;
        const dstRow = y * stride;
        for (let x = 0; x < stride; x++) {
          const val = raw[srcRow + x];
          const a = x >= 4 ? out[dstRow + x - 4] : 0;
          const b = y > 0 ? out[dstRow - stride + x] : 0;
          const c = x >= 4 && y > 0 ? out[dstRow - stride + x - 4] : 0;
          if (filter === 0) out[dstRow + x] = val;
          else if (filter === 1) out[dstRow + x] = (val + a) & 0xff;
          else if (filter === 2) out[dstRow + x] = (val + b) & 0xff;
          else if (filter === 3) out[dstRow + x] = (val + ((a + b) >> 1)) & 0xff;
          else if (filter === 4) out[dstRow + x] = (val + paeth(a, b, c)) & 0xff;
          else throw new Error(`Unsupported PNG filter ${filter}`);
        }
      }
      return { width, height, data: out };
    };
    const makeSolid = (w: number, h: number, r: number, g: number, b: number, a: number): Buffer => {
      const px = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        px[i * 4] = r;
        px[i * 4 + 1] = g;
        px[i * 4 + 2] = b;
        px[i * 4 + 3] = a;
      }
      return encodeRgbaPng(w, h, px);
    };
    const makeCircle = (w: number, h: number, radius: number): Buffer => {
      const px = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (Math.hypot(x - w / 2, y - h / 2) <= radius) {
            const i = (y * w + x) * 4;
            px[i] = 255;
            px[i + 1] = 255;
            px[i + 2] = 255;
            px[i + 3] = 255;
          }
        }
      }
      return encodeRgbaPng(w, h, px);
    };

    // 1. Standalone vs Atlas golden parity with batching + normal & inverted FBO clipTo
    const parityDir = makeTempDir("openrig-m4-parity-");
    mkdirSync(join(parityDir, "assets", "layers"), { recursive: true });
    writeFileSync(join(parityDir, "assets", "layers", "bg.png"), makeSolid(64, 64, 40, 120, 160, 255));
    writeFileSync(join(parityDir, "assets", "layers", "bg2.png"), makeSolid(64, 64, 40, 120, 160, 255));
    writeFileSync(join(parityDir, "assets", "layers", "mask.png"), makeCircle(64, 64, 24));
    writeFileSync(join(parityDir, "assets", "layers", "fg.png"), makeSolid(64, 64, 230, 90, 60, 255));
    writeFileSync(join(parityDir, "assets", "layers", "dot.png"), makeSolid(16, 16, 250, 210, 60, 255));

    const parityProject = makeTestProject({
      meta: { name: "Atlas Parity", canvas: { width: 128, height: 128 } },
      assets: {
        bg: { path: "assets/layers/bg.png", width: 64, height: 64 },
        bg2: { path: "assets/layers/bg2.png", width: 64, height: 64 },
        mask: { path: "assets/layers/mask.png", width: 64, height: 64 },
        fg: { path: "assets/layers/fg.png", width: 64, height: 64 },
        dot: { path: "assets/layers/dot.png", width: 16, height: 16 },
      },
      nodes: [
        {
          id: "bg_a",
          type: "mesh",
          name: "BG A",
          parentId: null,
          assetId: "bg",
          position: [0, 0],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 10,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
        {
          id: "bg_b",
          type: "mesh",
          name: "BG B",
          parentId: null,
          assetId: "bg2",
          position: [64, 0],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 11,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
        {
          id: "mask_base",
          type: "mesh",
          name: "Mask",
          parentId: null,
          assetId: "mask",
          position: [32, 32],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 20,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
        {
          id: "clipped_in",
          type: "mesh",
          name: "Clip In",
          parentId: null,
          assetId: "fg",
          position: [32, 32],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 30,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          clipTo: { targetIds: ["mask_base"], inverted: false },
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
        {
          id: "clipped_out",
          type: "mesh",
          name: "Clip Out",
          parentId: null,
          assetId: "dot",
          position: [32, 32],
          pivot: [0.5, 0.5],
          rotation: 0,
          scale: [1, 1],
          zDepth: 0,
          drawOrder: 40,
          opacity: 1,
          visible: true,
          blendMode: "normal",
          clipTo: { targetIds: ["mask_base"], inverted: true },
          meshSpec: { kind: "grid", cols: 1, rows: 1 },
        },
      ],
    });
    writeFileSync(join(parityDir, "rig.json"), JSON.stringify(parityProject), "utf-8");

    const standaloneFrame = await renderPoseFrame(parityDir, {
      outputPath: join(parityDir, "standalone.png"),
      width: 128,
      height: 128,
      clearColor: [0, 0, 0, 0],
      useAtlas: false,
    });
    const atlasFrame = await renderPoseFrame(parityDir, {
      outputPath: join(parityDir, "atlas.png"),
      width: 128,
      height: 128,
      clearColor: [0, 0, 0, 0],
      useAtlas: true,
    });

    expect(atlasFrame.stats.atlasPages).toBe(1);
    expect(atlasFrame.stats.mainDrawCalls).toBeLessThan(standaloneFrame.stats.mainDrawCalls);
    expect(atlasFrame.stats.maskPasses).toBe(1);

    const imgS = decodeRgbaPng(readFileSync(standaloneFrame.outputPath));
    const imgA = decodeRgbaPng(readFileSync(atlasFrame.outputPath));
    expect(imgA.width).toBe(imgS.width);
    expect(imgA.height).toBe(imgS.height);
    let maxChannelDiff = 0;
    for (let i = 0; i < imgS.data.length; i++) {
      const d = Math.abs(imgS.data[i] - imgA.data[i]);
      if (d > maxChannelDiff) maxChannelDiff = d;
    }
    expect(maxChannelDiff).toBeLessThanOrEqual(2);

    // Downsampled 64x64 parity check verifies zero atlas mipmap bleed
    const standaloneSmall = await renderPoseFrame(parityDir, {
      outputPath: join(parityDir, "standalone-64.png"),
      width: 64,
      height: 64,
      clearColor: [0, 0, 0, 0],
      useAtlas: false,
      mipmaps: true,
    });
    const atlasSmall = await renderPoseFrame(parityDir, {
      outputPath: join(parityDir, "atlas-64.png"),
      width: 64,
      height: 64,
      clearColor: [0, 0, 0, 0],
      useAtlas: true,
      mipmaps: true,
    });
    const imgSSmall = decodeRgbaPng(readFileSync(standaloneSmall.outputPath));
    const imgASmall = decodeRgbaPng(readFileSync(atlasSmall.outputPath));
    let maxSmallDiff = 0;
    for (let i = 0; i < imgSSmall.data.length; i++) {
      const d = Math.abs(imgSSmall.data[i] - imgASmall.data[i]);
      if (d > maxSmallDiff) maxSmallDiff = d;
    }
    expect(maxSmallDiff).toBeLessThanOrEqual(4);

    // 2. Premultiplied multiply/screen tint pixel accuracy & transparent corner zero-bleed
    const renderTintFrame = async (
      name: string,
      multiplyColor?: [number, number, number, number],
      screenColor?: [number, number, number, number],
    ) => {
      const dir = makeTempDir(`openrig-m4-tint-${name}-`);
      mkdirSync(join(dir, "assets", "layers"), { recursive: true });
      writeFileSync(join(dir, "assets", "layers", "card.png"), makeSolid(64, 64, 200, 160, 120, 255));
      const proj = makeTestProject({
        meta: { name: `Tint ${name}`, canvas: { width: 128, height: 128 } },
        assets: { card: { path: "assets/layers/card.png", width: 64, height: 64 } },
        nodes: [
          {
            id: "card",
            type: "mesh",
            name: "Card",
            parentId: null,
            assetId: "card",
            position: [32, 32],
            pivot: [0.5, 0.5],
            rotation: 0,
            scale: [1, 1],
            zDepth: 0,
            drawOrder: 1,
            opacity: 1,
            visible: true,
            blendMode: "normal",
            ...(multiplyColor ? { multiplyColor } : {}),
            ...(screenColor ? { screenColor } : {}),
            meshSpec: { kind: "grid", cols: 1, rows: 1 },
          },
        ],
      });
      writeFileSync(join(dir, "rig.json"), JSON.stringify(proj), "utf-8");
      const res = await renderPoseFrame(dir, {
        outputPath: join(dir, `${name}.png`),
        width: 128,
        height: 128,
        clearColor: [0, 0, 0, 0],
        useAtlas: true,
      });
      return decodeRgbaPng(readFileSync(res.outputPath));
    };

    const pxAt = (img: { width: number; data: Uint8Array }, x: number, y: number) => {
      const i = (y * img.width + x) * 4;
      return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]];
    };

    const baseTintImg = await renderTintFrame("base");
    const mulTintImg = await renderTintFrame("mul", [0.5, 0.5, 1, 1]);
    const scrTintImg = await renderTintFrame("scr", undefined, [0.6, 0.1, 0.1, 0]);

    const expectedBase = applyPremultipliedTint([200 / 255, 160 / 255, 120 / 255, 1]);
    const expectedMul = applyPremultipliedTint([200 / 255, 160 / 255, 120 / 255, 1], [0.5, 0.5, 1, 1]);
    const expectedScr = applyPremultipliedTint(
      [200 / 255, 160 / 255, 120 / 255, 1],
      [1, 1, 1, 1],
      [0.6, 0.1, 0.1, 0],
    );

    const checkCenter = (img: { width: number; data: Uint8Array }, exp: [number, number, number, number]) => {
      const actual = pxAt(img, 64, 64);
      for (let c = 0; c < 4; c++) {
        expect(Math.abs(actual[c] - exp[c] * 255)).toBeLessThanOrEqual(2);
      }
      // Transparent background corner must remain strictly [0, 0, 0, 0]
      expect(pxAt(img, 4, 4)).toEqual([0, 0, 0, 0]);
    };

    checkCenter(baseTintImg, expectedBase);
    checkCenter(mulTintImg, expectedMul);
    checkCenter(scrTintImg, expectedScr);
  }, 30_000);
});
