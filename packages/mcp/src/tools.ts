import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { buildCornerSynthesisOps } from "@openrig/core";
import { createDemoProject } from "@openrig/core/demo";
import {
  importPngFolderToProject,
  importPsdToProject,
  suggestAutoRigOps,
} from "@openrig/importers";
import { bakeModifier } from "@openrig/modifiers";
import { exportStandalonePlayer, renderContactSheet } from "@openrig/renderer-webgl";
import {
  KeyformProperty,
  OpenRigProject,
  SceneOp,
  applyOperations,
  validateProject,
} from "@openrig/spec";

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
    schemaVersion: project.schemaVersion,
    meta: project.meta,
    parameters: project.parameters,
    nodes: project.nodes.map((n) => {
      if (n.type === "mesh") {
        return {
          id: n.id,
          type: n.type,
          name: n.name,
          parentId: n.parentId,
          assetId: n.assetId,
          semanticRole: n.semanticRole,
          position: n.position,
          rotation: n.rotation,
          scale: n.scale,
          zDepth: n.zDepth,
          drawOrder: n.drawOrder,
          pivot: n.pivot,
          opacity: n.opacity,
          visible: n.visible,
          blendMode: n.blendMode,
          clipTo: n.clipTo,
          meshSpec: n.meshSpec,
        };
      }
      if (n.type === "warp_deformer") {
        return {
          id: n.id,
          type: n.type,
          name: n.name,
          parentId: n.parentId,
          bounds: n.bounds,
          cols: n.cols,
          rows: n.rows,
          interpolation: n.interpolation,
          controlPoints: n.controlPoints,
        };
      }
      return {
        id: n.id,
        type: n.type,
        name: n.name,
        parentId: n.parentId,
        position: n.position,
        rotation: n.rotation,
        scale: n.scale,
      };
    }),
    keyforms: project.keyforms,
    modifiers: project.modifiers,
    physics: project.physics,
    glue: project.glue ?? [],
    presetNames: Object.keys(project.presets),
    presets: project.presets,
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

export function toolRigAutoSetup(args: { projectDir: string }) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const ops = suggestAutoRigOps(project);
  const { project: next, inverseOps, warnings } = applyOperations(project, ops);
  const validation = validateProject(next);
  if (!validation.ok) {
    return { applied: false, opsCount: ops.length, warnings, validation };
  }
  writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
  return {
    applied: true,
    opsCount: ops.length,
    inverseOps,
    warnings,
    modifierCount: next.modifiers.length,
    validation,
  };
}

export function toolRigSynthesizeCorners(args: {
  projectDir: string;
  targetId: string;
  property: KeyformProperty;
  paramX: string;
  paramY: string;
  centerX?: number;
  centerY?: number;
}) {
  const rigPath = resolve(args.projectDir, "rig.json");
  const project = JSON.parse(readFileSync(rigPath, "utf-8")) as OpenRigProject;
  const ops = buildCornerSynthesisOps(project, {
    targetId: args.targetId,
    property: args.property,
    paramX: args.paramX,
    paramY: args.paramY,
    centerX: args.centerX,
    centerY: args.centerY,
  });
  const { project: next, inverseOps, warnings } = applyOperations(project, ops);
  const validation = validateProject(next);
  if (!validation.ok) {
    return { applied: false, opsCount: ops.length, warnings, validation };
  }
  writeFileSync(rigPath, JSON.stringify(next, null, 2), "utf-8");
  return {
    applied: true,
    opsCount: ops.length,
    inverseOps,
    warnings,
    keyformCount: next.keyforms.length,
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

export function toolProjectExportPlayer(args: {
  projectDir: string;
  outputDir: string;
  singleFile?: boolean;
}) {
  return exportStandalonePlayer(args.projectDir, args.outputDir, {
    singleFile: args.singleFile,
  });
}
