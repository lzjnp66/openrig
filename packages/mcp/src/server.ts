#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { KeyformPropertySchema, SceneOpSchema } from "@openrig/spec";
import { z } from "zod";
import {
  toolModifierBake,
  toolProjectCreateDemo,
  toolProjectExportPlayer,
  toolProjectImport,
  toolProjectValidate,
  toolRenderContactSheet,
  toolRigAutoSetup,
  toolRigSynthesizeCorners,
  toolSceneApplyOps,
  toolSceneInspect,
} from "./tools.js";

const server = new McpServer({
  name: "openrig",
  version: "0.2.0",
});

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

server.tool(
  "project_create_demo",
  "Create the built-in 13-layer procedural demo portrait project (optionally raw/unrigged for agent rigging practice).",
  { outputDir: z.string(), rigged: z.boolean().optional() },
  async (args) => ok(toolProjectCreateDemo(args)),
);

server.tool(
  "project_import",
  "Import a layered PSD file or transparent PNG folder into an OpenRig project and generate assets/labeled_overview.png.",
  { inputPath: z.string(), outputDir: z.string() },
  async (args) => ok(toolProjectImport(args)),
);

server.tool(
  "scene_inspect",
  "Inspect project metadata, nodes, transforms, warp deformers, keyforms, physics, glue, modifiers, parameters, presets, and static validation diagnostics.",
  { projectDir: z.string() },
  async (args) => ok(toolSceneInspect(args)),
);

server.tool(
  "scene_apply_ops",
  "Apply a batch of validated atomic SceneOp mutations to rig.json and return inverseOps for undo.",
  { projectDir: z.string(), ops: z.array(SceneOpSchema) },
  async (args) => ok(toolSceneApplyOps(args)),
);

server.tool(
  "rig_auto_setup",
  "Heuristically infer semantic roles, parent/clip hierarchy, zDepth, pivots, and SmartModifiers for a project.",
  { projectDir: z.string() },
  async (args) => ok(toolRigAutoSetup(args)),
);

server.tool(
  "rig_synthesize_corners",
  "Synthesize missing 2D corner keyforms from 1D axis bindings on (paramX, paramY) for a target node property.",
  {
    projectDir: z.string(),
    targetId: z.string(),
    property: KeyformPropertySchema,
    paramX: z.string(),
    paramY: z.string(),
  },
  async (args) => ok(toolRigSynthesizeCorners(args)),
);

server.tool(
  "modifier_bake",
  "Bake a SmartModifier permanently into standard WarpDeformer, Parameter, Physics, and Keyform nodes.",
  { projectDir: z.string(), modifierId: z.string() },
  async (args) => ok(toolModifierBake(args)),
);

server.tool(
  "project_validate",
  "Run full schema and semantic diagnostics (cycles, missing assets/masks, warp point counts).",
  { projectDir: z.string() },
  async (args) => ok(toolProjectValidate(args)),
);

server.tool(
  "render_contact_sheet",
  "Headlessly render a multi-pose WebGL2 contact sheet PNG via host Chrome/Edge for visual self-verification.",
  {
    projectDir: z.string(),
    outputPath: z.string().optional(),
    poses: z.array(z.string()).optional(),
  },
  async (args) => ok(await toolRenderContactSheet(args)),
);

server.tool(
  "project_export_player",
  "Export a self-contained interactive HTML/WebGL2 player folder or single-file HTML (supports ?transparent=1 for OBS).",
  { projectDir: z.string(), outputDir: z.string(), singleFile: z.boolean().optional() },
  async (args) => ok(toolProjectExportPlayer(args)),
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
