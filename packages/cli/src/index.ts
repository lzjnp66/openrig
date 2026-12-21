#!/usr/bin/env node
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { createDemoProject } from "@openrig/core/demo";
import { importPngFolderToProject, importPsdToProject } from "@openrig/importers";
import { bakeModifier } from "@openrig/modifiers";
import { exportStandalonePlayer, renderContactSheet } from "@openrig/renderer-webgl";
import { OpenRigProject, SceneOp, applyOperations, validateProject } from "@openrig/spec";
import { startStudioServer } from "./studio-server.js";

function readFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

function usage(): void {
  console.log(`OpenRig CLI v0.1.0

Commands:
  openrig demo <dir> [--raw]                  Generate built-in 13-layer demo portrait
  openrig import <psd-or-dir> -o <dir>        Import PSD or PNG folder into OpenRig project
  openrig inspect <dir> [--json]              Inspect scene nodes, modifiers, and diagnostics
  openrig apply <dir> --ops <file-or-json>    Apply atomic SceneOp[] and save rig.json
  openrig bake <dir> --modifier <id>          Bake a SmartModifier into native deformers/keyforms
  openrig snapshot <dir> -o <out.png> [--poses a,b,c]
                                              Headless render multi-pose contact sheet via Chrome/Edge
  openrig export <dir> -o <dist-dir>          Export standalone interactive HTML player
  openrig studio <dir> [--port 4173]          Launch local visual editor with live WS reload`);
}

async function main(): Promise<void> {
  const [, , cmd, ...args] = process.argv;
  if (!cmd || cmd === "-h" || cmd === "--help") {
    usage();
    return;
  }

  switch (cmd) {
    case "demo": {
      const target = args.find((a) => !a.startsWith("-")) ?? "./tmp-demo";
      const rigged = !hasFlag(args, "--raw");
      const absOut = resolve(target);
      const bundle = createDemoProject({ rigged });
      for (const [rel, buf] of Object.entries(bundle.files)) {
        const dst = resolve(absOut, rel);
        mkdirSync(dirname(dst), { recursive: true });
        writeFileSync(dst, buf);
      }
      writeFileSync(resolve(absOut, "rig.json"), JSON.stringify(bundle.project, null, 2), "utf-8");
      console.log(`Created ${rigged ? "rigged" : "raw"} demo project at ${absOut} (${bundle.project.nodes.length} layers)`);
      break;
    }

    case "import": {
      const input = args.find((a) => !a.startsWith("-"));
      const out = readFlag(args, "-o") ?? readFlag(args, "--out");
      if (!input || !out) {
        throw new Error("Usage: openrig import <psd-or-dir> -o <project-dir>");
      }
      const absIn = resolve(input);
      const st = statSync(absIn);
      const res = st.isDirectory()
        ? importPngFolderToProject(absIn, out)
        : extname(absIn).toLowerCase() === ".psd"
          ? importPsdToProject(absIn, out)
          : (() => {
              throw new Error(`Unsupported import input: ${input}`);
            })();
      console.log(`Imported ${res.layerCount} layers -> ${res.rigPath}`);
      console.log(`Agent overview image -> ${res.overviewPath}`);
      break;
    }

    case "inspect": {
      const dir = args.find((a) => !a.startsWith("-")) ?? ".";
      const rigPath = resolve(dir, "rig.json");
      const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
      const validation = validateProject(project);

      if (hasFlag(args, "--json")) {
        console.log(JSON.stringify({ project, validation }, null, 2));
        return;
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
      break;
    }

    case "apply": {
      const dir = args.find((a) => !a.startsWith("-")) ?? ".";
      const opsArg = readFlag(args, "--ops");
      if (!opsArg) throw new Error("Usage: openrig apply <dir> --ops <file-or-json>");
      const opsRaw = opsArg.trim().startsWith("[") ? opsArg : readFileSync(resolve(opsArg), "utf-8");
      const ops = JSON.parse(opsRaw) as SceneOp[];
      const rigPath = resolve(dir, "rig.json");
      const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
      const { project: next, warnings } = applyOperations(project, ops);
      const v = validateProject(next);
      if (!v.ok) {
        console.error(JSON.stringify(v, null, 2));
        process.exitCode = 1;
        return;
      }
      writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
      console.log(`Applied ${ops.length} ops -> ${rigPath}${warnings.length ? ` (${warnings.length} warnings)` : ""}`);
      for (const w of warnings) console.warn(`  [WARN] ${w}`);
      break;
    }

    case "bake": {
      const dir = args.find((a) => !a.startsWith("-")) ?? ".";
      const modId = readFlag(args, "--modifier");
      if (!modId) throw new Error("Usage: openrig bake <dir> --modifier <id>");
      const rigPath = resolve(dir, "rig.json");
      const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
      const next = bakeModifier(project, modId);
      const v = validateProject(next);
      if (!v.ok) {
        console.error(JSON.stringify(v, null, 2));
        process.exitCode = 1;
        return;
      }
      writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
      console.log(`Baked modifier "${modId}" into native deformers/keyforms -> ${rigPath}`);
      break;
    }

    case "snapshot": {
      const dir = args.find((a) => !a.startsWith("-")) ?? ".";
      const out = readFlag(args, "-o") ?? readFlag(args, "--out") ?? resolve(dir, "contact_sheet.png");
      const posesRaw = readFlag(args, "--poses");
      const poses = posesRaw ? posesRaw.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
      const res = await renderContactSheet(dir, { outputPath: out, poses });
      console.log(`Rendered contact sheet (${res.width}x${res.height}, poses=${res.poses.join(",")}) -> ${res.outputPath}`);
      break;
    }

    case "export": {
      const dir = args.find((a) => !a.startsWith("-")) ?? ".";
      const out = readFlag(args, "-o") ?? readFlag(args, "--out") ?? resolve(dir, "dist-player");
      const res = exportStandalonePlayer(dir, out);
      console.log(`Exported standalone player -> ${res.outputDir}`);
      break;
    }

    case "studio": {
      const dir = args.find((a) => !a.startsWith("-")) ?? ".";
      const port = Number(readFlag(args, "--port") ?? "4173");
      startStudioServer(dir, port);
      break;
    }

    default:
      usage();
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
