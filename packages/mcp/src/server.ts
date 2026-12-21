#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { SceneOpSchema } from "@openrig/spec";
import { z } from "zod";
import {
  toolModifierBake,
  toolProjectCreateDemo,
  toolProjectExportPlayer,
  toolProjectImport,
  toolProjectValidate,
  toolRenderContactSheet,
  toolSceneApplyOps,
  toolSceneInspect,
} from "./tools.js";

const server = new McpServer({
  name: "openrig",
  version: "0.1.0",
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
  "Inspect project metadata, nodes, roles, masks, modifiers, parameters, presets, and static validation diagnostics.",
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
  "Export a self-contained interactive HTML/WebGL2 player folder (supports ?transparent=1 for OBS).",
  { projectDir: z.string(), outputDir: z.string() },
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
