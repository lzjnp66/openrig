import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { OpenRigProject, SCHEMA_VERSION } from "@openrig/spec";
import {
  BROWSER_CANDIDATES,
  DEFAULT_POSES,
  escapeEmbeddedJson,
  exportStandalonePlayer,
  findHostBrowserExecutable,
  renderPoseFrame,
  resolveContactSheetPoses,
  resolvePoseParams,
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
    expect(html).toContain("<title>&lt;script&gt;alert(1)&lt;/script&gt; — OpenRig Player</title>");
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
    expect(html).toContain("<title>&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt; — OpenRig Player</title>");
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
});
