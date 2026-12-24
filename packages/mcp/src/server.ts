#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  Color4Schema,
  KeyformCurveSchema,
  KeyformPropertySchema,
  KeyformValueSchema,
  SceneOpSchema,
  Vec2Schema,
} from "@openrig/spec";
import { z } from "zod";
import {
  toolModifierBake,
  toolNodeSetTint,
  toolProjectCreateDemo,
  toolProjectExportPlayer,
  toolProjectImport,
  toolProjectValidate,
  toolRenderContactSheet,
  toolRenderPoseFrame,
  toolRigAutoSetup,
  toolRigPatchKeyform,
  toolRigSynthesizeCorners,
  toolSceneApplyOps,
  toolSceneInspect,
  toolSceneInspectAtlas,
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
  "Inspect project metadata, assets, nodes (including tints and mesh vertexCount), transforms, warp deformers, keyforms, physics, glue, modifiers, parameters, presets, summary counts, and static validation diagnostics.",
  { projectDir: z.string() },
  async (args) => ok(toolSceneInspect(args)),
);

server.tool(
  "scene_inspect_atlas",
  "Simulate MaxRects texture atlas packing (pages, fillRatio, oversized fallback) and estimate standalone vs atlas WebGL2 draw calls, mask passes, and batch breaks for a pose.",
  {
    projectDir: z.string(),
    maxSize: z.number().int().positive().optional(),
    padding: z.number().int().nonnegative().optional(),
    powerOfTwo: z.boolean().optional(),
    pose: z.string().optional(),
    overrides: z.record(z.string(), z.number()).optional(),
  },
  async (args) => ok(toolSceneInspectAtlas(args)),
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
  "node_set_tint",
  "Set or clear premultiplied-safe multiplyColor/screenColor tints on a mesh node (pass null to reset) and return inverseOps for undo.",
  {
    projectDir: z.string(),
    nodeId: z.string(),
    multiplyColor: Color4Schema.nullable().optional(),
    screenColor: Color4Schema.nullable().optional(),
  },
  async (args) => ok(toolNodeSetTint(args)),
);

server.tool(
  "rig_patch_keyform",
  "Create or patch a keyform binding (supports sparseDeltas for vertex_deltas/warp_deltas with optional auto-seeded rest pose, plus easing curve metadata).",
  {
    projectDir: z.string(),
    targetId: z.string(),
    property: KeyformPropertySchema,
    coords: z.record(z.string(), z.number()),
    value: KeyformValueSchema.optional(),
    sparseDeltas: z.array(z.object({ index: z.number().int().nonnegative(), delta: Vec2Schema })).optional(),
    curve: KeyformCurveSchema.nullable().optional(),
    keyformId: z.string().optional(),
    autoSeedRest: z.boolean().optional(),
  },
  async (args) => ok(toolRigPatchKeyform(args)),
);

server.tool(
  "rig_synthesize_corners",
  "Synthesize missing 2D or 3D+ corner keyforms from lower-dimensional bindings on (paramX, paramY) or axes[] for a target node property.",
  {
    projectDir: z.string(),
    targetId: z.string(),
    property: KeyformPropertySchema,
    paramX: z.string().optional(),
    paramY: z.string().optional(),
    centerX: z.number().optional(),
    centerY: z.number().optional(),
    axes: z.array(z.string()).min(2).optional(),
    centers: z.record(z.string(), z.number()).optional(),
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
  "Headlessly render a multi-pose WebGL2 contact sheet PNG via host Chrome/Edge for visual self-verification (supports ad-hoc poseOverrides and useAtlas toggle).",
  {
    projectDir: z.string(),
    outputPath: z.string().optional(),
    poses: z.array(z.string()).optional(),
    poseOverrides: z.record(z.string(), z.record(z.string(), z.number())).optional(),
    useAtlas: z.boolean().optional(),
  },
  async (args) => ok(await toolRenderContactSheet(args)),
);

server.tool(
  "render_pose_frame",
  "Headlessly render a single full-resolution WebGL2 pose frame PNG and return real render frame statistics (drawCalls, mainDrawCalls, maskPasses, textureBinds, batchedMeshes, atlasPages).",
  {
    projectDir: z.string(),
    outputPath: z.string().optional(),
    pose: z.string().optional(),
    overrides: z.record(z.string(), z.number()).optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    useAtlas: z.boolean().optional(),
  },
  async (args) => ok(await toolRenderPoseFrame(args)),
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
