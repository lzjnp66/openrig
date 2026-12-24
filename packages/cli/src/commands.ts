import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { createDemoProject } from "@openrig/core/demo";
import {
  importPngFolderToProject,
  importPsdToProject,
  suggestAutoRigOps,
} from "@openrig/importers";
import { bakeModifier } from "@openrig/modifiers";
import { exportStandalonePlayer, renderContactSheet } from "@openrig/renderer-webgl";
import {
  OpenRigProject,
  SceneOp,
  applyOperations,
  migrateProject,
  validateProject,
} from "@openrig/spec";
import { startStudioServer } from "./studio-server.js";

const VALUE_FLAGS = new Set(["-o", "--out", "--ops", "--modifier", "--poses", "--port"]);

function readFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

function getPositionals(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (VALUE_FLAGS.has(arg)) {
      i++;
      continue;
    }
    if (arg.startsWith("-")) continue;
    out.push(arg);
  }
  return out;
}

function resolveRigPath(dirOrFile: string): string {
  const abs = resolve(dirOrFile);
  if (existsSync(abs) && statSync(abs).isFile()) {
    return abs;
  }
  return resolve(abs, "rig.json");
}

export function usage(): string {
  return `OpenRig CLI v0.2.0

Commands:
  openrig demo <dir> [--raw] [--auto-rig]     Generate built-in 13-layer demo portrait
  openrig import <psd-or-dir> -o <dir> [--auto-rig]
                                              Import PSD or PNG folder into OpenRig project
  openrig inspect <dir> [--json]              Inspect scene nodes, modifiers, and diagnostics
  openrig validate <dir> [--json]             Validate rig.json schema & semantics
  openrig migrate <dir> [--out <path>]        Migrate v0.1–v0.3 rig.json to v0.4
  openrig apply <dir> --ops <file-or-json>    Apply atomic SceneOp[] and save rig.json
  openrig bake <dir> --modifier <id>          Bake a SmartModifier into native deformers/keyforms
  openrig snapshot <dir> -o <out.png> [--poses a,b,c]
                                              Headless render multi-pose contact sheet via Chrome/Edge
  openrig export <dir> -o <dist-dir-or-html> [--single-file]
                                              Export standalone interactive HTML player
  openrig studio <dir> [--port 4173]          Launch local visual editor with live WS reload`;
}

export async function runCli(argv: string[]): Promise<number> {
  const [cmd, ...args] = argv;
  if (!cmd || cmd === "-h" || cmd === "--help") {
    console.log(usage());
    return 0;
  }

  const pos = getPositionals(args);

  switch (cmd) {
    case "demo": {
      const target = pos[0] ?? "./tmp-demo";
      const rigged = !hasFlag(args, "--raw");
      const autoRig = hasFlag(args, "--auto-rig");
      const absOut = resolve(target);
      const bundle = createDemoProject({ rigged });
      let project = bundle.project;
      if (autoRig) {
        const ops = suggestAutoRigOps(project);
        if (ops.length > 0) {
          project = applyOperations(project, ops).project;
        }
      }
      for (const [rel, buf] of Object.entries(bundle.files)) {
        const dst = resolve(absOut, rel);
        mkdirSync(dirname(dst), { recursive: true });
        writeFileSync(dst, buf);
      }
      writeFileSync(resolve(absOut, "rig.json"), JSON.stringify(project, null, 2), "utf-8");
      console.log(
        `Created ${rigged || autoRig ? "rigged" : "raw"} demo project at ${absOut} (${project.nodes.length} layers)`,
      );
      return 0;
    }

    case "import": {
      const input = pos[0];
      const out = readFlag(args, "-o") ?? readFlag(args, "--out");
      if (!input || !out) {
        throw new Error("Usage: openrig import <psd-or-dir> -o <project-dir> [--auto-rig]");
      }
      const autoRig = hasFlag(args, "--auto-rig");
      const absIn = resolve(input);
      const st = statSync(absIn);
      const res = st.isDirectory()
        ? importPngFolderToProject(absIn, out, { autoRig })
        : extname(absIn).toLowerCase() === ".psd"
          ? importPsdToProject(absIn, out, { autoRig })
          : (() => {
              throw new Error(`Unsupported import input: ${input}`);
            })();
      console.log(`Imported ${res.layerCount} layers -> ${res.rigPath}`);
      console.log(`Agent overview image -> ${res.overviewPath}`);
      return 0;
    }

    case "inspect": {
      const dir = pos[0] ?? ".";
      const rigPath = resolveRigPath(dir);
      const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
      const validation = validateProject(project);

      if (hasFlag(args, "--json")) {
        console.log(JSON.stringify({ project, validation }, null, 2));
        return 0;
      }

      console.log(`Project: ${project.meta.name} (${project.meta.canvas.width}x${project.meta.canvas.height})`);
      console.log(`Nodes (${project.nodes.length}):`);
      for (const n of project.nodes) {
        if (n.type === "mesh") {
          const clip = n.clipTo ? ` clip=[${n.clipTo.targetIds.join(",")}]` : "";
          console.log(`  - [mesh] ${n.id} (${n.name}) role=${n.semanticRole ?? "-"} parent=${n.parentId ?? "root"} z=${n.zDepth} order=${n.drawOrder}${clip}`);
        } else {
          console.log(`  - [${n.type}] ${n.id} (${n.name}) parent=${n.parentId ?? "root"}`);
        }
      }
      console.log(`Modifiers (${project.modifiers.length}): ${project.modifiers.map((m) => `${m.id}:${m.type}(${m.enabled ? "on" : "off"})`).join(", ") || "none"}`);
      console.log(`Parameters (${project.parameters.length}): ${project.parameters.map((p) => p.id).join(", ")}`);
      console.log(`Validation: ${validation.ok ? "OK" : "FAILED"} (${validation.errors.length} errors, ${validation.warnings.length} warnings)`);
      for (const e of validation.errors) console.log(`  [ERROR] ${e.code}: ${e.message}`);
      for (const w of validation.warnings) console.log(`  [WARN]  ${w.code}: ${w.message}`);
      return 0;
    }

    case "validate": {
      const dir = pos[0] ?? ".";
      const rigPath = resolveRigPath(dir);
      const raw = JSON.parse(readFileSync(rigPath, "utf-8")) as unknown;
      const validation = validateProject(raw);

      if (hasFlag(args, "--json")) {
        console.log(JSON.stringify(validation, null, 2));
      } else {
        console.log(
          `Validation: ${validation.ok ? "OK" : "FAILED"} (${validation.errors.length} errors, ${validation.warnings.length} warnings)`,
        );
        for (const e of validation.errors) console.log(`  [ERROR] ${e.code}: ${e.message}`);
        for (const w of validation.warnings) console.log(`  [WARN]  ${w.code}: ${w.message}`);
      }
      return validation.ok ? 0 : 1;
    }

    case "migrate": {
      const dir = pos[0] ?? ".";
      const rigPath = resolveRigPath(dir);
      const raw = JSON.parse(readFileSync(rigPath, "utf-8")) as unknown;
      const migrated = migrateProject(raw);
      const outArg = readFlag(args, "--out") ?? readFlag(args, "-o");
      let outPath = rigPath;
      if (outArg) {
        const absOut = resolve(outArg);
        outPath =
          existsSync(absOut) && statSync(absOut).isDirectory()
            ? resolve(absOut, "rig.json")
            : absOut;
      }
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, JSON.stringify(migrated, null, 2), "utf-8");
      console.log(`Migrated project to v${migrated.schemaVersion} -> ${outPath}`);
      return 0;
    }

    case "apply": {
      const dir = pos[0] ?? ".";
      const opsArg = readFlag(args, "--ops");
      if (!opsArg) throw new Error("Usage: openrig apply <dir> --ops <file-or-json>");
      const opsRaw = opsArg.trim().startsWith("[") ? opsArg : readFileSync(resolve(opsArg), "utf-8");
      const ops = JSON.parse(opsRaw) as SceneOp[];
      const rigPath = resolveRigPath(dir);
      const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
      const { project: next, warnings } = applyOperations(project, ops);
      const v = validateProject(next);
      if (!v.ok) {
        console.error(JSON.stringify(v, null, 2));
        return 1;
      }
      writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
      console.log(`Applied ${ops.length} ops -> ${rigPath}${warnings.length ? ` (${warnings.length} warnings)` : ""}`);
      for (const w of warnings) console.warn(`  [WARN] ${w}`);
      return 0;
    }

    case "bake": {
      const dir = pos[0] ?? ".";
      const modId = readFlag(args, "--modifier");
      if (!modId) throw new Error("Usage: openrig bake <dir> --modifier <id>");
      const rigPath = resolveRigPath(dir);
      const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
      const next = bakeModifier(project, modId);
      const v = validateProject(next);
      if (!v.ok) {
        console.error(JSON.stringify(v, null, 2));
        return 1;
      }
      writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
      console.log(`Baked modifier "${modId}" into native deformers/keyforms -> ${rigPath}`);
      return 0;
    }

    case "snapshot": {
      const dir = pos[0] ?? ".";
      const out = readFlag(args, "-o") ?? readFlag(args, "--out") ?? resolve(dir, "contact_sheet.png");
      const posesRaw = readFlag(args, "--poses");
      const poses = posesRaw ? posesRaw.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
      const res = await renderContactSheet(dir, { outputPath: out, poses });
      console.log(`Rendered contact sheet (${res.width}x${res.height}, poses=${res.poses.join(",")}) -> ${res.outputPath}`);
      return 0;
    }

    case "export": {
      const dir = pos[0] ?? ".";
      const singleFile = hasFlag(args, "--single-file");
      const out =
        readFlag(args, "-o") ??
        readFlag(args, "--out") ??
        resolve(dir, singleFile ? "dist-player/index.html" : "dist-player");
      const res = exportStandalonePlayer(dir, out, { singleFile });
      const target = singleFile ? resolve(res.outputDir, res.files[0]) : res.outputDir;
      console.log(`Exported standalone player${singleFile ? " (single-file)" : ""} -> ${target}`);
      return 0;
    }

    case "studio": {
      const dir = pos[0] ?? ".";
      const port = Number(readFlag(args, "--port") ?? "4173");
      await startStudioServer(dir, port);
      return 0;
    }

    default:
      console.log(usage());
      return 1;
  }
}
