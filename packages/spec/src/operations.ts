import { z } from "zod";
import {
  AssetDefSchema,
  BlendModeSchema,
  ClipRefSchema,
  Color4Schema,
  GlueConstraintSchema,
  KeyformBindingSchema,
  MeshSpecSchema,
  OpenRigProject,
  ParameterDefSchema,
  PhysicsRigDefSchema,
  SceneNode,
  SceneNodeSchema,
  SemanticRoleSchema,
  SmartModifierSchema,
  Vec2Schema,
  WarpBoundsSchema,
} from "./schema.js";

export const SceneOpSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("set_parent"),
    nodeId: z.string().min(1),
    parentId: z.string().min(1).nullable(),
  }),
  z.object({
    op: z.literal("set_pivot"),
    nodeId: z.string().min(1),
    pivot: Vec2Schema,
  }),
  z.object({
    op: z.literal("set_role"),
    nodeId: z.string().min(1),
    semanticRole: SemanticRoleSchema.optional(),
  }),
  z.object({
    op: z.literal("set_clip"),
    nodeId: z.string().min(1),
    clipTo: ClipRefSchema.optional(),
  }),
  z.object({
    op: z.literal("set_z_depth"),
    nodeId: z.string().min(1),
    zDepth: z.number(),
  }),
  z.object({
    op: z.literal("set_draw_order"),
    nodeId: z.string().min(1),
    drawOrder: z.number(),
  }),
  z.object({
    op: z.literal("set_visible"),
    nodeId: z.string().min(1),
    visible: z.boolean(),
  }),
  z.object({
    op: z.literal("set_opacity"),
    nodeId: z.string().min(1),
    opacity: z.number().min(0).max(1),
  }),
  z.object({
    op: z.literal("set_transform"),
    nodeId: z.string().min(1),
    position: Vec2Schema.optional(),
    rotation: z.number().optional(),
    scale: Vec2Schema.optional(),
  }),
  z.object({
    op: z.literal("set_mesh_spec"),
    nodeId: z.string().min(1),
    meshSpec: MeshSpecSchema,
  }),
  z.object({
    op: z.literal("upsert_node"),
    node: SceneNodeSchema,
  }),
  z.object({
    op: z.literal("remove_node"),
    nodeId: z.string().min(1),
  }),
  z.object({
    op: z.literal("upsert_parameter"),
    parameter: ParameterDefSchema,
  }),
  z.object({
    op: z.literal("remove_parameter"),
    parameterId: z.string().min(1),
  }),
  z.object({
    op: z.literal("set_keyform"),
    keyform: KeyformBindingSchema,
  }),
  z.object({
    op: z.literal("remove_keyform"),
    keyformId: z.string().min(1),
  }),
  z.object({
    op: z.literal("upsert_modifier"),
    modifier: SmartModifierSchema,
  }),
  z.object({
    op: z.literal("remove_modifier"),
    modifierId: z.string().min(1),
  }),
  z.object({
    op: z.literal("upsert_physics"),
    physics: PhysicsRigDefSchema,
  }),
  z.object({
    op: z.literal("remove_physics"),
    physicsId: z.string().min(1),
  }),
  z.object({
    op: z.literal("save_preset"),
    name: z.string().min(1),
    values: z.record(z.string().min(1), z.number()),
  }),
  z.object({
    op: z.literal("remove_preset"),
    name: z.string().min(1),
  }),
  z.object({
    op: z.literal("update_meta"),
    name: z.string().min(1).optional(),
    author: z.string().optional(),
    canvas: z
      .object({
        width: z.number().positive(),
        height: z.number().positive(),
      })
      .optional(),
  }),
  z.object({
    op: z.literal("rename_node"),
    nodeId: z.string().min(1),
    name: z.string().min(1),
  }),
  z.object({
    op: z.literal("set_blend_mode"),
    nodeId: z.string().min(1),
    blendMode: BlendModeSchema,
  }),
  z.object({
    op: z.literal("set_tint"),
    nodeId: z.string().min(1),
    multiplyColor: Color4Schema.nullable().optional(),
    screenColor: Color4Schema.nullable().optional(),
  }),
  z.object({
    op: z.literal("set_warp_points"),
    nodeId: z.string().min(1),
    controlPoints: z.array(Vec2Schema),
    bounds: WarpBoundsSchema.optional(),
    interpolation: z.enum(["bilinear", "bicubic"]).optional(),
  }),
  z.object({
    op: z.literal("upsert_asset"),
    assetId: z.string().min(1),
    asset: AssetDefSchema,
  }),
  z.object({
    op: z.literal("remove_asset"),
    assetId: z.string().min(1),
  }),
  z.object({
    op: z.literal("upsert_glue"),
    glue: GlueConstraintSchema,
  }),
  z.object({
    op: z.literal("remove_glue"),
    glueId: z.string().min(1),
  }),
]);
export type SceneOp = z.infer<typeof SceneOpSchema>;

export interface ApplyOperationsResult {
  project: OpenRigProject;
  inverseOps: SceneOp[];
  warnings: string[];
}

function cloneProject(project: OpenRigProject): OpenRigProject {
  return structuredClone(project);
}

function findNode(nodes: SceneNode[], nodeId: string): SceneNode | undefined {
  return nodes.find((n) => n.id === nodeId);
}

export function applyOperations(
  input: OpenRigProject,
  ops: SceneOp[],
): ApplyOperationsResult {
  const project = cloneProject(input);
  const inverseOps: SceneOp[] = [];
  const warnings: string[] = [];

  for (const op of ops) {
    switch (op.op) {
      case "set_parent": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node) {
          warnings.push(`Node not found for set_parent: ${op.nodeId}`);
          break;
        }
        const prev = node.parentId;
        node.parentId = op.parentId;
        inverseOps.push({ op: "set_parent", nodeId: op.nodeId, parentId: prev });
        break;
      }
      case "set_pivot": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type !== "mesh") {
          warnings.push(`Mesh node not found for set_pivot: ${op.nodeId}`);
          break;
        }
        const prev: [number, number] = [node.pivot[0], node.pivot[1]];
        node.pivot = [op.pivot[0], op.pivot[1]];
        inverseOps.push({ op: "set_pivot", nodeId: op.nodeId, pivot: prev });
        break;
      }
      case "set_role": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type !== "mesh") {
          warnings.push(`Mesh node not found for set_role: ${op.nodeId}`);
          break;
        }
        const prev = node.semanticRole;
        if (op.semanticRole === undefined) {
          delete node.semanticRole;
        } else {
          node.semanticRole = op.semanticRole;
        }
        inverseOps.push({ op: "set_role", nodeId: op.nodeId, semanticRole: prev });
        break;
      }
      case "set_clip": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type !== "mesh") {
          warnings.push(`Mesh node not found for set_clip: ${op.nodeId}`);
          break;
        }
        const prev = node.clipTo ? structuredClone(node.clipTo) : undefined;
        if (op.clipTo === undefined) {
          delete node.clipTo;
        } else {
          node.clipTo = structuredClone(op.clipTo);
        }
        inverseOps.push({ op: "set_clip", nodeId: op.nodeId, clipTo: prev });
        break;
      }
      case "set_z_depth": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type !== "mesh") {
          warnings.push(`Mesh node not found for set_z_depth: ${op.nodeId}`);
          break;
        }
        const prev = node.zDepth;
        node.zDepth = op.zDepth;
        inverseOps.push({ op: "set_z_depth", nodeId: op.nodeId, zDepth: prev });
        break;
      }
      case "set_draw_order": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type !== "mesh") {
          warnings.push(`Mesh node not found for set_draw_order: ${op.nodeId}`);
          break;
        }
        const prev = node.drawOrder;
        node.drawOrder = op.drawOrder;
        inverseOps.push({ op: "set_draw_order", nodeId: op.nodeId, drawOrder: prev });
        break;
      }
      case "set_visible": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type !== "mesh") {
          warnings.push(`Mesh node not found for set_visible: ${op.nodeId}`);
          break;
        }
        const prev = node.visible;
        node.visible = op.visible;
        inverseOps.push({ op: "set_visible", nodeId: op.nodeId, visible: prev });
        break;
      }
      case "set_opacity": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type !== "mesh") {
          warnings.push(`Mesh node not found for set_opacity: ${op.nodeId}`);
          break;
        }
        const prev = node.opacity;
        node.opacity = op.opacity;
        inverseOps.push({ op: "set_opacity", nodeId: op.nodeId, opacity: prev });
        break;
      }
      case "set_transform": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type === "warp_deformer") {
          warnings.push(`Transformable node not found for set_transform: ${op.nodeId}`);
          break;
        }
        const inv: SceneOp = {
          op: "set_transform",
          nodeId: op.nodeId,
          position: [node.position[0], node.position[1]],
          rotation: node.rotation,
          scale: [node.scale[0], node.scale[1]],
        };
        if (op.position) node.position = [op.position[0], op.position[1]];
        if (op.rotation !== undefined) node.rotation = op.rotation;
        if (op.scale) node.scale = [op.scale[0], op.scale[1]];
        inverseOps.push(inv);
        break;
      }
      case "set_mesh_spec": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type !== "mesh") {
          warnings.push(`Mesh node not found for set_mesh_spec: ${op.nodeId}`);
          break;
        }
        const prev = structuredClone(node.meshSpec);
        node.meshSpec = structuredClone(op.meshSpec);
        inverseOps.push({ op: "set_mesh_spec", nodeId: op.nodeId, meshSpec: prev });
        break;
      }
      case "upsert_node": {
        const idx = project.nodes.findIndex((n) => n.id === op.node.id);
        if (idx >= 0) {
          const prev = structuredClone(project.nodes[idx]);
          project.nodes[idx] = structuredClone(op.node);
          inverseOps.push({ op: "upsert_node", node: prev });
        } else {
          project.nodes.push(structuredClone(op.node));
          inverseOps.push({ op: "remove_node", nodeId: op.node.id });
        }
        break;
      }
      case "remove_node": {
        const idx = project.nodes.findIndex((n) => n.id === op.nodeId);
        if (idx < 0) {
          warnings.push(`Node not found for remove_node: ${op.nodeId}`);
          break;
        }
        const [removed] = project.nodes.splice(idx, 1);
        inverseOps.push({ op: "upsert_node", node: structuredClone(removed) });
        break;
      }
      case "upsert_parameter": {
        const idx = project.parameters.findIndex((p) => p.id === op.parameter.id);
        if (idx >= 0) {
          const prev = structuredClone(project.parameters[idx]);
          project.parameters[idx] = structuredClone(op.parameter);
          inverseOps.push({ op: "upsert_parameter", parameter: prev });
        } else {
          project.parameters.push(structuredClone(op.parameter));
          inverseOps.push({ op: "remove_parameter", parameterId: op.parameter.id });
        }
        break;
      }
      case "remove_parameter": {
        const idx = project.parameters.findIndex((p) => p.id === op.parameterId);
        if (idx < 0) {
          warnings.push(`Parameter not found for remove_parameter: ${op.parameterId}`);
          break;
        }
        const [removed] = project.parameters.splice(idx, 1);
        inverseOps.push({ op: "upsert_parameter", parameter: structuredClone(removed) });
        break;
      }
      case "set_keyform": {
        const idx = project.keyforms.findIndex((k) => k.id === op.keyform.id);
        if (idx >= 0) {
          const prev = structuredClone(project.keyforms[idx]);
          project.keyforms[idx] = structuredClone(op.keyform);
          inverseOps.push({ op: "set_keyform", keyform: prev });
        } else {
          project.keyforms.push(structuredClone(op.keyform));
          inverseOps.push({ op: "remove_keyform", keyformId: op.keyform.id });
        }
        break;
      }
      case "remove_keyform": {
        const idx = project.keyforms.findIndex((k) => k.id === op.keyformId);
        if (idx < 0) {
          warnings.push(`Keyform not found for remove_keyform: ${op.keyformId}`);
          break;
        }
        const [removed] = project.keyforms.splice(idx, 1);
        inverseOps.push({ op: "set_keyform", keyform: structuredClone(removed) });
        break;
      }
      case "upsert_modifier": {
        const idx = project.modifiers.findIndex((m) => m.id === op.modifier.id);
        if (idx >= 0) {
          const prev = structuredClone(project.modifiers[idx]);
          project.modifiers[idx] = structuredClone(op.modifier);
          inverseOps.push({ op: "upsert_modifier", modifier: prev });
        } else {
          project.modifiers.push(structuredClone(op.modifier));
          inverseOps.push({ op: "remove_modifier", modifierId: op.modifier.id });
        }
        break;
      }
      case "remove_modifier": {
        const idx = project.modifiers.findIndex((m) => m.id === op.modifierId);
        if (idx < 0) {
          warnings.push(`Modifier not found for remove_modifier: ${op.modifierId}`);
          break;
        }
        const [removed] = project.modifiers.splice(idx, 1);
        inverseOps.push({ op: "upsert_modifier", modifier: structuredClone(removed) });
        break;
      }
      case "upsert_physics": {
        const idx = project.physics.findIndex((p) => p.id === op.physics.id);
        if (idx >= 0) {
          const prev = structuredClone(project.physics[idx]);
          project.physics[idx] = structuredClone(op.physics);
          inverseOps.push({ op: "upsert_physics", physics: prev });
        } else {
          project.physics.push(structuredClone(op.physics));
          inverseOps.push({ op: "remove_physics", physicsId: op.physics.id });
        }
        break;
      }
      case "remove_physics": {
        const idx = project.physics.findIndex((p) => p.id === op.physicsId);
        if (idx < 0) {
          warnings.push(`Physics rig not found for remove_physics: ${op.physicsId}`);
          break;
        }
        const [removed] = project.physics.splice(idx, 1);
        inverseOps.push({ op: "upsert_physics", physics: structuredClone(removed) });
        break;
      }
      case "save_preset": {
        if (op.name in project.presets) {
          inverseOps.push({
            op: "save_preset",
            name: op.name,
            values: structuredClone(project.presets[op.name]),
          });
        } else {
          inverseOps.push({ op: "remove_preset", name: op.name });
        }
        project.presets[op.name] = structuredClone(op.values);
        break;
      }
      case "remove_preset": {
        if (!(op.name in project.presets)) {
          warnings.push(`Preset not found for remove_preset: ${op.name}`);
          break;
        }
        inverseOps.push({
          op: "save_preset",
          name: op.name,
          values: structuredClone(project.presets[op.name]),
        });
        delete project.presets[op.name];
        break;
      }
      case "update_meta": {
        const inv: Extract<SceneOp, { op: "update_meta" }> = { op: "update_meta" };
        if (op.name !== undefined) {
          inv.name = project.meta.name;
          project.meta.name = op.name;
        }
        if ("author" in op) {
          inv.author = project.meta.author;
          if (op.author === undefined) {
            delete project.meta.author;
          } else {
            project.meta.author = op.author;
          }
        }
        if (op.canvas !== undefined) {
          inv.canvas = {
            width: project.meta.canvas.width,
            height: project.meta.canvas.height,
          };
          project.meta.canvas = {
            width: op.canvas.width,
            height: op.canvas.height,
          };
        }
        inverseOps.push(inv);
        break;
      }
      case "rename_node": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node) {
          warnings.push(`Node not found for rename_node: ${op.nodeId}`);
          break;
        }
        const prev = node.name;
        node.name = op.name;
        inverseOps.push({ op: "rename_node", nodeId: op.nodeId, name: prev });
        break;
      }
      case "set_blend_mode": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type !== "mesh") {
          warnings.push(`Mesh node not found for set_blend_mode: ${op.nodeId}`);
          break;
        }
        const prev = node.blendMode;
        node.blendMode = op.blendMode;
        inverseOps.push({ op: "set_blend_mode", nodeId: op.nodeId, blendMode: prev });
        break;
      }
      case "set_tint": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type !== "mesh") {
          warnings.push(`Mesh node not found for set_tint: ${op.nodeId}`);
          break;
        }
        const inv: Extract<SceneOp, { op: "set_tint" }> = {
          op: "set_tint",
          nodeId: op.nodeId,
        };
        if ("multiplyColor" in op) {
          inv.multiplyColor = node.multiplyColor ? ([...node.multiplyColor] as [number, number, number, number]) : null;
          if (op.multiplyColor === null || op.multiplyColor === undefined) {
            delete node.multiplyColor;
          } else {
            node.multiplyColor = [...op.multiplyColor] as [number, number, number, number];
          }
        }
        if ("screenColor" in op) {
          inv.screenColor = node.screenColor ? ([...node.screenColor] as [number, number, number, number]) : null;
          if (op.screenColor === null || op.screenColor === undefined) {
            delete node.screenColor;
          } else {
            node.screenColor = [...op.screenColor] as [number, number, number, number];
          }
        }
        inverseOps.push(inv);
        break;
      }
      case "set_warp_points": {
        const node = findNode(project.nodes, op.nodeId);
        if (!node || node.type !== "warp_deformer") {
          warnings.push(`WarpDeformer node not found for set_warp_points: ${op.nodeId}`);
          break;
        }
        const inv: Extract<SceneOp, { op: "set_warp_points" }> = {
          op: "set_warp_points",
          nodeId: op.nodeId,
          controlPoints: node.controlPoints.map(([x, y]) => [x, y]),
        };
        node.controlPoints = op.controlPoints.map(([x, y]) => [x, y]);
        if (op.bounds !== undefined) {
          inv.bounds = structuredClone(node.bounds);
          node.bounds = structuredClone(op.bounds);
        }
        if (op.interpolation !== undefined) {
          inv.interpolation = node.interpolation;
          node.interpolation = op.interpolation;
        }
        inverseOps.push(inv);
        break;
      }
      case "upsert_asset": {
        if (op.assetId in project.assets) {
          const prev = structuredClone(project.assets[op.assetId]);
          project.assets[op.assetId] = structuredClone(op.asset);
          inverseOps.push({ op: "upsert_asset", assetId: op.assetId, asset: prev });
        } else {
          project.assets[op.assetId] = structuredClone(op.asset);
          inverseOps.push({ op: "remove_asset", assetId: op.assetId });
        }
        break;
      }
      case "remove_asset": {
        if (!(op.assetId in project.assets)) {
          warnings.push(`Asset not found for remove_asset: ${op.assetId}`);
          break;
        }
        const prev = structuredClone(project.assets[op.assetId]);
        delete project.assets[op.assetId];
        inverseOps.push({ op: "upsert_asset", assetId: op.assetId, asset: prev });
        break;
      }
      case "upsert_glue": {
        if (!project.glue) {
          project.glue = [];
        }
        const idx = project.glue.findIndex((g) => g.id === op.glue.id);
        if (idx >= 0) {
          const prev = structuredClone(project.glue[idx]);
          project.glue[idx] = structuredClone(op.glue);
          inverseOps.push({ op: "upsert_glue", glue: prev });
        } else {
          project.glue.push(structuredClone(op.glue));
          inverseOps.push({ op: "remove_glue", glueId: op.glue.id });
        }
        break;
      }
      case "remove_glue": {
        const glueList = project.glue ?? [];
        const idx = glueList.findIndex((g) => g.id === op.glueId);
        if (idx < 0) {
          warnings.push(`Glue constraint not found for remove_glue: ${op.glueId}`);
          break;
        }
        const [removed] = glueList.splice(idx, 1);
        inverseOps.push({ op: "upsert_glue", glue: structuredClone(removed) });
        break;
      }
    }
  }

  inverseOps.reverse();
  return { project, inverseOps, warnings };
}
