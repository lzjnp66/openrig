import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { RigRuntime } from "@openrig/core";
import { getBuiltinModifierPlugins } from "@openrig/modifiers";
import { OpenRigProject, SCHEMA_VERSION, validateProject } from "@openrig/spec";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = resolve(__dirname, "../../..");
const CLI_BIN = resolve(__dirname, "../dist/index.js");

function runCliBin(args: string[]) {
  return spawnSync(process.execPath, [CLI_BIN, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf-8",
    timeout: 15_000,
  });
}

describe("OpenRig v0.2 black-box CLI & cross-package acceptance", () => {
  const tempDirs: string[] = [];

  function makeTempDir(prefix = "openrig-v02-acc-"): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("bumps root + all 8 workspace packages to 0.2.0 and prints v0.2.0 CLI banner", () => {
    const pkgPaths = [
      "package.json",
      "packages/spec/package.json",
      "packages/core/package.json",
      "packages/modifiers/package.json",
      "packages/importers/package.json",
      "packages/renderer-webgl/package.json",
      "packages/player/package.json",
      "packages/editor/package.json",
      "packages/cli/package.json",
      "packages/mcp/package.json",
    ];
    for (const rel of pkgPaths) {
      const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, rel), "utf-8")) as { version: string };
      expect(pkg.version, rel).toBe("0.2.0");
    }

    expect(existsSync(CLI_BIN)).toBe(true);
    const help = runCliBin(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("OpenRig CLI v0.2.0");
    expect(help.stdout).toContain("validate");
    expect(help.stdout).toContain("migrate");
    expect(help.stdout).toContain("--auto-rig");
    expect(help.stdout).toContain("--single-file");
  });

  it("executes demo --raw --auto-rig -> apply -> bake -> validate -> export -> migrate via CLI binary", () => {
    const tmp = makeTempDir();
    const projDir = join(tmp, "demo-e2e");
    const exportDir = join(tmp, "player-out");

    // 1. demo --raw --auto-rig
    const demoRes = runCliBin(["demo", projDir, "--raw", "--auto-rig"]);
    expect(demoRes.status, demoRes.stderr).toBe(0);

    const initialRig = JSON.parse(readFileSync(join(projDir, "rig.json"), "utf-8")) as OpenRigProject;
    expect(initialRig.schemaVersion).toBe(SCHEMA_VERSION);
    expect(initialRig.glue).toEqual([]);
    expect(initialRig.modifiers.some((m) => m.type === "lip_sync")).toBe(true);
    expect(initialRig.modifiers.some((m) => m.type === "hair_sway")).toBe(true);

    // 2. apply v0.2 ops (update_meta, rename_node, set_blend_mode, upsert_glue)
    const opsJson = JSON.stringify([
      { op: "update_meta", name: "BlackBox Portrait v0.2", author: "QA" },
      { op: "rename_node", nodeId: "head", name: "Head Main" },
      { op: "set_blend_mode", nodeId: "hair_back", blendMode: "multiply" },
      {
        op: "upsert_glue",
        glue: {
          id: "glue_head_body",
          name: "Head Body Seam",
          enabled: true,
          meshAId: "head",
          meshBId: "body",
          bias: 0.5,
          strength: 0.8,
          pairs: [{ indexA: 0, indexB: 0, weight: 1 }],
        },
      },
    ]);
    const applyRes = runCliBin(["apply", projDir, "--ops", opsJson]);
    expect(applyRes.status, applyRes.stderr).toBe(0);

    // 3. bake hair_sway modifier
    const hairMod = initialRig.modifiers.find((m) => m.type === "hair_sway")!;
    const bakeRes = runCliBin(["bake", projDir, "--modifier", hairMod.id]);
    expect(bakeRes.status, bakeRes.stderr).toBe(0);

    // 4. validate --json -> exit 0
    const valRes = runCliBin(["validate", projDir, "--json"]);
    expect(valRes.status, valRes.stderr).toBe(0);
    const valJson = JSON.parse(valRes.stdout) as { ok: boolean; errors: unknown[] };
    expect(valJson.ok).toBe(true);
    expect(valJson.errors).toEqual([]);

    // 5. export standalone player
    const expRes = runCliBin(["export", projDir, "-o", exportDir]);
    expect(expRes.status, expRes.stderr).toBe(0);
    expect(existsSync(join(exportDir, "index.html"))).toBe(true);
    expect(existsSync(join(exportDir, "player.js"))).toBe(true);
    expect(existsSync(join(exportDir, "rig.json"))).toBe(true);
    expect(existsSync(join(exportDir, "assets", "layers", "head.png"))).toBe(true);

    const exportedRig = JSON.parse(
      readFileSync(join(exportDir, "rig.json"), "utf-8"),
    ) as OpenRigProject;
    expect(exportedRig.meta.name).toBe("BlackBox Portrait v0.2");
    expect(exportedRig.glue).toHaveLength(1);
    expect(validateProject(exportedRig).ok).toBe(true);

    // Cross-package runtime evaluation of exported rig.json
    const rt = new RigRuntime(exportedRig, getBuiltinModifierPlugins());
    const frame = rt.step(1 / 60, { ParamMouthOpenY: 0.8, ParamWind: 0.5 }, false);
    expect(frame.meshes.length).toBe(13);

    // 5b. export single-file standalone player
    const singleHtmlPath = join(tmp, "single.html");
    const singleExpRes = runCliBin(["export", projDir, "-o", singleHtmlPath, "--single-file"]);
    expect(singleExpRes.status, singleExpRes.stderr).toBe(0);
    expect(existsSync(singleHtmlPath)).toBe(true);
    const singleHtml = readFileSync(singleHtmlPath, "utf-8");
    expect(singleHtml).toContain("data:image/png;base64,");
    expect(singleHtml).not.toContain('fetch("./rig.json")');

    // 6. migrate v0.1 -> current schemaVersion
    const v1Dir = join(tmp, "v1");
    mkdirSync(v1Dir, { recursive: true });
    const v1Obj = structuredClone(exportedRig) as unknown as Record<string, unknown>;
    v1Obj.schemaVersion = "0.1.0";
    delete v1Obj.glue;
    writeFileSync(join(v1Dir, "rig.json"), JSON.stringify(v1Obj, null, 2), "utf-8");

    const v2Out = join(tmp, "v2", "rig.json");
    const migRes = runCliBin(["migrate", v1Dir, "--out", v2Out]);
    expect(migRes.status, migRes.stderr).toBe(0);
    const migrated = JSON.parse(readFileSync(v2Out, "utf-8")) as OpenRigProject;
    expect(migrated.schemaVersion).toBe(SCHEMA_VERSION);
    expect(migrated.glue).toEqual([]);

    // 7. validate broken rig -> process exits with code 1
    const brokenDir = join(tmp, "broken");
    mkdirSync(brokenDir, { recursive: true });
    const brokenRig = structuredClone(exportedRig);
    brokenRig.nodes[0].parentId = "missing_parent";
    writeFileSync(join(brokenDir, "rig.json"), JSON.stringify(brokenRig, null, 2), "utf-8");
    const badValRes = runCliBin(["validate", brokenDir]);
    expect(badValRes.status).toBe(1);
  });

  it("keeps pnpm-lock.yaml importers in parity with all workspace:* dependencies", () => {
    type DepGroup = "dependencies" | "devDependencies" | "optionalDependencies";
    type LockDepEntry = { specifier?: string; version?: string };
    type LockImporter = Partial<Record<DepGroup, Record<string, LockDepEntry>>>;

    function unquoteYamlScalar(raw: string): string {
      const trimmed = raw.trim();
      if (
        (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
        (trimmed.startsWith('"') && trimmed.endsWith('"'))
      ) {
        return trimmed.slice(1, -1);
      }
      return trimmed;
    }

    function parseLockfileImporters(lockContent: string): Record<string, LockImporter> {
      const importers: Record<string, LockImporter> = {};
      let inImporters = false;
      let currentImporter: string | null = null;
      let currentGroup: DepGroup | null = null;
      let currentPkg: string | null = null;

      for (const rawLine of lockContent.split(/\r?\n/)) {
        const line = rawLine.replace(/\s+$/, "");
        if (!line || line.trimStart().startsWith("#")) continue;
        if (line === "---") {
          inImporters = false;
          currentImporter = null;
          currentGroup = null;
          currentPkg = null;
          continue;
        }

        const indent = line.length - line.trimStart().length;
        const trimmed = line.trimStart();

        if (indent === 0) {
          inImporters = trimmed === "importers:";
          currentImporter = null;
          currentGroup = null;
          currentPkg = null;
          continue;
        }

        if (!inImporters) continue;

        if (indent === 2 && trimmed.endsWith(":")) {
          currentImporter = unquoteYamlScalar(trimmed.slice(0, -1));
          importers[currentImporter] ??= {};
          currentGroup = null;
          currentPkg = null;
        } else if (indent === 4 && currentImporter) {
          const colonIdx = trimmed.indexOf(":");
          if (colonIdx !== -1) {
            const groupName = unquoteYamlScalar(trimmed.slice(0, colonIdx));
            if (
              groupName === "dependencies" ||
              groupName === "devDependencies" ||
              groupName === "optionalDependencies"
            ) {
              currentGroup = groupName;
              importers[currentImporter][currentGroup] ??= {};
            } else {
              currentGroup = null;
            }
            currentPkg = null;
          }
        } else if (indent === 6 && currentImporter && currentGroup && trimmed.endsWith(":")) {
          currentPkg = unquoteYamlScalar(trimmed.slice(0, -1));
          importers[currentImporter][currentGroup]![currentPkg] ??= {};
        } else if (indent === 8 && currentImporter && currentGroup && currentPkg) {
          const colonIdx = trimmed.indexOf(":");
          if (colonIdx !== -1) {
            const prop = unquoteYamlScalar(trimmed.slice(0, colonIdx));
            const val = unquoteYamlScalar(trimmed.slice(colonIdx + 1));
            const entry = importers[currentImporter][currentGroup]![currentPkg]!;
            if (prop === "specifier") entry.specifier = val;
            if (prop === "version") entry.version = val;
          }
        }
      }

      return importers;
    }

    const packageDirs = readdirSync(resolve(REPO_ROOT, "packages"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(resolve(REPO_ROOT, "packages", entry.name, "package.json")))
      .map((entry) => entry.name)
      .sort();
    expect(packageDirs).toHaveLength(9);

    const manifestTargets = [
      { importerKey: ".", relPkgPath: "package.json" },
      ...packageDirs.map((dir) => ({
        importerKey: `packages/${dir}`,
        relPkgPath: `packages/${dir}/package.json`,
      })),
    ];

    type PkgJson = {
      name: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };

    const nameToDir = new Map<string, string>();
    const parsedManifests = manifestTargets.map((target) => {
      const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, target.relPkgPath), "utf-8")) as PkgJson;
      if (target.importerKey.startsWith("packages/")) {
        nameToDir.set(pkg.name, target.importerKey.slice("packages/".length));
      }
      return { ...target, pkg };
    });

    const lockImporters = parseLockfileImporters(
      readFileSync(resolve(REPO_ROOT, "pnpm-lock.yaml"), "utf-8"),
    );

    const depGroups: DepGroup[] = ["dependencies", "devDependencies", "optionalDependencies"];
    let checkedWorkspaceDeps = 0;

    for (const { importerKey, relPkgPath, pkg } of parsedManifests) {
      const lockImporter = lockImporters[importerKey];
      expect(lockImporter, `missing importer '${importerKey}' in pnpm-lock.yaml`).toBeDefined();

      for (const group of depGroups) {
        const deps = pkg[group] ?? {};
        for (const [depName, depSpec] of Object.entries(deps)) {
          if (depSpec !== "workspace:*") continue;
          checkedWorkspaceDeps++;

          const targetDir = nameToDir.get(depName);
          expect(targetDir, `${relPkgPath} references unknown workspace package ${depName}`).toBeDefined();

          const expectedVersion =
            importerKey === "." ? `link:packages/${targetDir}` : `link:../${targetDir}`;
          const lockEntry = lockImporter?.[group]?.[depName];
          expect(
            lockEntry,
            `pnpm-lock.yaml importer '${importerKey}.${group}' missing '${depName}'`,
          ).toEqual({
            specifier: "workspace:*",
            version: expectedVersion,
          });
        }
      }
    }

    expect(checkedWorkspaceDeps).toBeGreaterThan(0);
    expect(lockImporters["packages/editor"]?.dependencies?.["@openrig/importers"]).toEqual({
      specifier: "workspace:*",
      version: "link:../importers",
    });
  });
});
