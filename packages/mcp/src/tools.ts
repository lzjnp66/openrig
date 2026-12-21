import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { createDemoProject } from "@openrig/core/demo";
import { importPngFolderToProject, importPsdToProject } from "@openrig/importers";
import { bakeModifier } from "@openrig/modifiers";
import { exportStandalonePlayer, renderContactSheet } from "@openrig/renderer-webgl";
import { OpenRigProject, SceneOp, applyOperations, validateProject } from "@openrig/spec";

export function toolProjectCreateDemo(args: { outputDir: string; rigged?: boolean }) {
  const absOut = resolve(args.outputDir);
  const bundle = createDemoProject({ rigged: args.rigged ?? true });
  for (const [rel, buf] of Object.entries(bundle.files)) {
    const dst = resolve(absOut, rel);
    mkdirSync(dirname(dst), { recursive: true });
    writeFileSync(dst, buf);
  }
  const rigPath = resolve(absOut, "rig.json");
  writeFileSync(rigPath, JSON.stringify(bundle.project, null, 2), "utf-8");
  return {
    projectDir: absOut,
    rigPath,
    layerCount: bundle.project.nodes.length,
    rigged: args.rigged ?? true,
  };
}

export function toolProjectImport(args: { inputPath: string; outputDir: string }) {
  const absIn = resolve(args.inputPath);
  const st = statSync(absIn);
  const res = st.isDirectory()
    ? importPngFolderToProject(absIn, args.outputDir)
    : extname(absIn).toLowerCase() === ".psd"
      ? importPsdToProject(absIn, args.outputDir)
      : (() => {
          throw new Error(`Unsupported input: ${args.inputPath}`);
        })();
  return {
    projectDir: res.projectDir,
    rigPath: res.rigPath,
    overviewPath: res.overviewPath,
    layerCount: res.layerCount,
  };
}

export function toolSceneInspect(args: { projectDir: string }) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const validation = validateProject(project);
  return {
    meta: project.meta,
    parameters: project.parameters,
    nodes: project.nodes.map((n) =>
      n.type === "mesh"
        ? {
            id: n.id,
            type: n.type,
            name: n.name,
            parentId: n.parentId,
            semanticRole: n.semanticRole,
            zDepth: n.zDepth,
            drawOrder: n.drawOrder,
            pivot: n.pivot,
            clipTo: n.clipTo,
          }
        : { id: n.id, type: n.type, name: n.name, parentId: n.parentId },
    ),
    modifiers: project.modifiers,
    presets: Object.keys(project.presets),
    validation,
  };
}

export function toolSceneApplyOps(args: { projectDir: string; ops: SceneOp[] }) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const { project: next, inverseOps, warnings } = applyOperations(project, args.ops);
  const validation = validateProject(next);
  if (!validation.ok) {
    return { applied: false, warnings, validation };
  }
  writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
  return {
    applied: true,
    appliedCount: args.ops.length,
    inverseOps,
    warnings,
    validation,
  };
}

export function toolModifierBake(args: { projectDir: string; modifierId: string }) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const next = bakeModifier(project, args.modifierId);
  const validation = validateProject(next);
  if (!validation.ok) {
    return { baked: false, validation };
  }
  writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
  return {
    baked: true,
    modifierId: args.modifierId,
    nodeCount: next.nodes.length,
    keyformCount: next.keyforms.length,
    physicsCount: next.physics.length,
    validation,
  };
}

export function toolProjectValidate(args: { projectDir: string }) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  return validateProject(project);
}

export async function toolRenderContactSheet(args: {
  projectDir: string;
  outputPath?: string;
  poses?: string[];
}) {
  const out = args.outputPath ?? resolve(args.projectDir, "contact_sheet.png");
  return await renderContactSheet(args.projectDir, {
    outputPath: out,
    poses: args.poses,
  });
}

export function toolProjectExportPlayer(args: { projectDir: string; outputDir: string }) {
  return exportStandalonePlayer(args.projectDir, args.outputDir);
}
