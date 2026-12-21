import { OpenRigProject, OpenRigProjectSchema } from "./schema.js";

export interface Diagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
  targetId?: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: Diagnostic[];
  warnings: Diagnostic[];
}

export function validateProject(raw: unknown): ValidationResult {
  const errors: Diagnostic[] = [];
  const warnings: Diagnostic[] = [];

  const parsed = OpenRigProjectSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push({
        severity: "error",
        code: "SCHEMA_INVALID",
        message: `${issue.path.join(".")}: ${issue.message}`,
      });
    }
    return { ok: false, errors, warnings };
  }

  const project: OpenRigProject = parsed.data;
  const nodeMap = new Map<string, (typeof project.nodes)[number]>();
  const paramMap = new Map<string, (typeof project.parameters)[number]>();
  const usedAssets = new Set<string>();

  for (const param of project.parameters) {
    if (paramMap.has(param.id)) {
      errors.push({
        severity: "error",
        code: "DUPLICATE_PARAMETER_ID",
        message: `Duplicate parameter id "${param.id}"`,
        targetId: param.id,
      });
    }
    paramMap.set(param.id, param);
    if (param.min >= param.max) {
      errors.push({
        severity: "error",
        code: "PARAM_RANGE_INVALID",
        message: `Parameter "${param.id}" min (${param.min}) must be less than max (${param.max})`,
        targetId: param.id,
      });
    } else if (param.default < param.min || param.default > param.max) {
      errors.push({
        severity: "error",
        code: "PARAM_DEFAULT_OUT_OF_RANGE",
        message: `Parameter "${param.id}" default (${param.default}) outside [${param.min}, ${param.max}]`,
        targetId: param.id,
      });
    }
  }

  for (const node of project.nodes) {
    if (nodeMap.has(node.id)) {
      errors.push({
        severity: "error",
        code: "DUPLICATE_NODE_ID",
        message: `Duplicate node id "${node.id}"`,
        targetId: node.id,
      });
    }
    nodeMap.set(node.id, node);
  }

  // Node structural & reference checks
  for (const node of project.nodes) {
    if (node.parentId !== null && !nodeMap.has(node.parentId)) {
      errors.push({
        severity: "error",
        code: "MISSING_PARENT",
        message: `Node "${node.id}" references missing parentId "${node.parentId}"`,
        targetId: node.id,
      });
    }

    if (node.type === "mesh") {
      if (!(node.assetId in project.assets)) {
        errors.push({
          severity: "error",
          code: "MISSING_ASSET",
          message: `Mesh node "${node.id}" references missing assetId "${node.assetId}"`,
          targetId: node.id,
        });
      } else {
        usedAssets.add(node.assetId);
      }

      if (node.clipTo) {
        for (const clipId of node.clipTo.targetIds) {
          if (!nodeMap.has(clipId)) {
            errors.push({
              severity: "error",
              code: "MISSING_CLIP_TARGET",
              message: `Mesh node "${node.id}" clipTo references missing node "${clipId}"`,
              targetId: node.id,
            });
          } else if (clipId === node.id) {
            errors.push({
              severity: "error",
              code: "SELF_CLIP",
              message: `Mesh node "${node.id}" cannot clip to itself`,
              targetId: node.id,
            });
          }
        }
      }

      if (
        node.pivot[0] < 0 ||
        node.pivot[0] > 1 ||
        node.pivot[1] < 0 ||
        node.pivot[1] > 1
      ) {
        warnings.push({
          severity: "warning",
          code: "PIVOT_OUT_OF_BOUNDS",
          message: `Mesh node "${node.id}" pivot [${node.pivot[0]}, ${node.pivot[1]}] is outside [0, 1]`,
          targetId: node.id,
        });
      }

      if (node.meshSpec.kind === "custom") {
        if (node.meshSpec.vertices.length !== node.meshSpec.uvs.length) {
          errors.push({
            severity: "error",
            code: "CUSTOM_MESH_MISMATCH",
            message: `Mesh node "${node.id}" vertices and uvs length mismatch`,
            targetId: node.id,
          });
        }
        if (node.meshSpec.triangles.length % 3 !== 0) {
          errors.push({
            severity: "error",
            code: "CUSTOM_MESH_TRIANGLES",
            message: `Mesh node "${node.id}" triangles index count must be divisible by 3`,
            targetId: node.id,
          });
        }
      }
    }

    if (node.type === "warp_deformer") {
      const expected = node.cols * node.rows;
      if (node.controlPoints.length !== expected) {
        errors.push({
          severity: "error",
          code: "WARP_CONTROL_COUNT_MISMATCH",
          message: `WarpDeformer "${node.id}" expects ${expected} control points (${node.cols}x${node.rows}), got ${node.controlPoints.length}`,
          targetId: node.id,
        });
      }
    }
  }

  // Cycle detection
  for (const node of project.nodes) {
    const visited = new Set<string>();
    let cur: string | null = node.id;
    while (cur !== null) {
      if (visited.has(cur)) {
        errors.push({
          severity: "error",
          code: "PARENT_CYCLE",
          message: `Detected cycle in parentId hierarchy involving "${cur}"`,
          targetId: node.id,
        });
        break;
      }
      visited.add(cur);
      cur = nodeMap.get(cur)?.parentId ?? null;
    }
  }

  // Keyform checks
  for (const kf of project.keyforms) {
    if (!nodeMap.has(kf.targetId)) {
      errors.push({
        severity: "error",
        code: "KEYFORM_MISSING_TARGET",
        message: `Keyform "${kf.id}" references missing node "${kf.targetId}"`,
        targetId: kf.id,
      });
    }
    for (const paramId of Object.keys(kf.coords)) {
      if (!paramMap.has(paramId)) {
        warnings.push({
          severity: "warning",
          code: "KEYFORM_UNKNOWN_PARAM",
          message: `Keyform "${kf.id}" references parameter "${paramId}" not listed in project.parameters`,
          targetId: kf.id,
        });
      }
    }
  }

  // Modifier checks
  const seenModIds = new Set<string>();
  for (const mod of project.modifiers) {
    if (seenModIds.has(mod.id)) {
      errors.push({
        severity: "error",
        code: "DUPLICATE_MODIFIER_ID",
        message: `Duplicate modifier id "${mod.id}"`,
        targetId: mod.id,
      });
    }
    seenModIds.add(mod.id);

    const checkNodeList = (ids: string[], label: string) => {
      for (const id of ids) {
        if (!nodeMap.has(id)) {
          errors.push({
            severity: "error",
            code: "MODIFIER_MISSING_TARGET",
            message: `Modifier "${mod.id}" (${label}) references missing node "${id}"`,
            targetId: mod.id,
          });
        }
      }
    };

    if (mod.type === "breath") {
      checkNodeList(mod.bodyIds, "bodyIds");
      checkNodeList(mod.headIds, "headIds");
    } else if (mod.type === "blink") {
      checkNodeList(mod.leftEyeIds, "leftEyeIds");
      checkNodeList(mod.rightEyeIds, "rightEyeIds");
      checkNodeList(mod.leftEyelidIds, "leftEyelidIds");
      checkNodeList(mod.rightEyelidIds, "rightEyelidIds");
    } else if (mod.type === "hair_sway") {
      checkNodeList(mod.targetIds, "targetIds");
    } else if (mod.type === "head_parallax") {
      checkNodeList([mod.headNodeId], "headNodeId");
      checkNodeList(mod.affectedIds, "affectedIds");
      checkNodeList(mod.pupilIds, "pupilIds");
    }
  }

  // Unused assets warning
  for (const assetId of Object.keys(project.assets)) {
    if (!usedAssets.has(assetId)) {
      warnings.push({
        severity: "warning",
        code: "UNUSED_ASSET",
        message: `Asset "${assetId}" is not referenced by any mesh node`,
        targetId: assetId,
      });
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}
