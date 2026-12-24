import { MeshNode, OpenRigProject, OpenRigProjectSchema } from "./schema.js";

function isRawVec2(v: unknown): v is [number, number] {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    typeof v[0] === "number" &&
    typeof v[1] === "number"
  );
}

function isVec2(v: unknown): v is [number, number] {
  return isRawVec2(v) && Number.isFinite(v[0]) && Number.isFinite(v[1]);
}

function isRawVec2Array(v: unknown): v is [number, number][] {
  return Array.isArray(v) && v.every((item) => isRawVec2(item));
}

function isVec2Array(v: unknown): v is [number, number][] {
  return Array.isArray(v) && v.every((item) => isVec2(item));
}

function isRawColor4(v: unknown): v is [number, number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 4 &&
    typeof v[0] === "number" &&
    typeof v[1] === "number" &&
    typeof v[2] === "number" &&
    typeof v[3] === "number"
  );
}

function isFiniteColor4(v: [number, number, number, number]): boolean {
  return (
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1]) &&
    Number.isFinite(v[2]) &&
    Number.isFinite(v[3])
  );
}

function isUnitColor4(v: [number, number, number, number]): boolean {
  return v.every((c) => c >= 0 && c <= 1);
}

function getMeshVertexCount(mesh: MeshNode): number {
  if (mesh.meshSpec.kind === "grid") {
    return (mesh.meshSpec.cols + 1) * (mesh.meshSpec.rows + 1);
  }
  return Math.floor(mesh.meshSpec.vertices.length / 2);
}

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

  // Clip cycle detection
  const clipState = new Map<string, 0 | 1 | 2>();
  const reportedClipCycles = new Set<string>();
  const visitClip = (nodeId: string) => {
    const state = clipState.get(nodeId) ?? 0;
    if (state === 2) return;
    if (state === 1) {
      if (!reportedClipCycles.has(nodeId)) {
        reportedClipCycles.add(nodeId);
        errors.push({
          severity: "error",
          code: "CLIP_CYCLE",
          message: `Detected cycle in clipTo hierarchy involving "${nodeId}"`,
          targetId: nodeId,
        });
      }
      return;
    }
    clipState.set(nodeId, 1);
    const node = nodeMap.get(nodeId);
    if (node?.type === "mesh" && node.clipTo) {
      for (const targetId of node.clipTo.targetIds) {
        if (targetId === nodeId || !nodeMap.has(targetId)) continue;
        visitClip(targetId);
      }
    }
    clipState.set(nodeId, 2);
  };
  for (const node of project.nodes) {
    if (node.type === "mesh" && node.clipTo && (clipState.get(node.id) ?? 0) === 0) {
      visitClip(node.id);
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
    const targetNode = nodeMap.get(kf.targetId);
    if (kf.property === "rotation" || kf.property === "opacity" || kf.property === "drawOrder") {
      if (typeof kf.value !== "number") {
        errors.push({
          severity: "error",
          code: "KEYFORM_VALUE_TYPE_MISMATCH",
          message: `Keyform "${kf.id}" property "${kf.property}" expects a number`,
          targetId: kf.id,
        });
      } else if (!Number.isFinite(kf.value)) {
        errors.push({
          severity: "error",
          code: "KEYFORM_VALUE_NON_FINITE",
          message: `Keyform "${kf.id}" property "${kf.property}" must be a finite number`,
          targetId: kf.id,
        });
      }
      if (kf.property === "drawOrder" && targetNode && targetNode.type !== "mesh") {
        errors.push({
          severity: "error",
          code: "KEYFORM_INVALID_TARGET",
          message: `Keyform "${kf.id}" property "drawOrder" requires a mesh target node, got "${targetNode.type}"`,
          targetId: kf.id,
        });
      }
    } else if (kf.property === "position" || kf.property === "scale") {
      if (!isRawVec2(kf.value)) {
        errors.push({
          severity: "error",
          code: "KEYFORM_VALUE_TYPE_MISMATCH",
          message: `Keyform "${kf.id}" property "${kf.property}" expects a [x, y] tuple`,
          targetId: kf.id,
        });
      } else if (!isVec2(kf.value)) {
        errors.push({
          severity: "error",
          code: "KEYFORM_VALUE_NON_FINITE",
          message: `Keyform "${kf.id}" property "${kf.property}" must contain finite numbers`,
          targetId: kf.id,
        });
      }
    } else if (kf.property === "warp_deltas") {
      if (!isRawVec2Array(kf.value)) {
        errors.push({
          severity: "error",
          code: "KEYFORM_VALUE_TYPE_MISMATCH",
          message: `Keyform "${kf.id}" property "warp_deltas" expects a Vec2[] array`,
          targetId: kf.id,
        });
      } else {
        if (!isVec2Array(kf.value)) {
          errors.push({
            severity: "error",
            code: "KEYFORM_VALUE_NON_FINITE",
            message: `Keyform "${kf.id}" property "warp_deltas" must contain finite numbers`,
            targetId: kf.id,
          });
        }
        if (targetNode?.type === "warp_deformer") {
          const expected = targetNode.cols * targetNode.rows;
          if (kf.value.length !== expected) {
            errors.push({
              severity: "error",
              code: "WARP_DELTA_COUNT_MISMATCH",
              message: `Keyform "${kf.id}" warp_deltas expects ${expected} points (${targetNode.cols}x${targetNode.rows}), got ${kf.value.length}`,
              targetId: kf.id,
            });
          }
        }
      }
    } else if (kf.property === "vertex_deltas") {
      if (!isRawVec2Array(kf.value)) {
        errors.push({
          severity: "error",
          code: "KEYFORM_VALUE_TYPE_MISMATCH",
          message: `Keyform "${kf.id}" property "vertex_deltas" expects a Vec2[] array`,
          targetId: kf.id,
        });
      } else {
        if (!isVec2Array(kf.value)) {
          errors.push({
            severity: "error",
            code: "KEYFORM_VALUE_NON_FINITE",
            message: `Keyform "${kf.id}" property "vertex_deltas" must contain finite numbers`,
            targetId: kf.id,
          });
        }
        if (targetNode) {
          if (targetNode.type !== "mesh") {
            errors.push({
              severity: "error",
              code: "KEYFORM_INVALID_TARGET",
              message: `Keyform "${kf.id}" property "vertex_deltas" requires a mesh target node, got "${targetNode.type}"`,
              targetId: kf.id,
            });
          } else {
            const expected = getMeshVertexCount(targetNode);
            if (kf.value.length !== expected) {
              errors.push({
                severity: "error",
                code: "VERTEX_DELTA_COUNT_MISMATCH",
                message: `Keyform "${kf.id}" vertex_deltas expects ${expected} vertices, got ${kf.value.length}`,
                targetId: kf.id,
              });
            }
          }
        }
      }
    } else if (kf.property === "multiplyColor" || kf.property === "screenColor") {
      if (!isRawColor4(kf.value)) {
        errors.push({
          severity: "error",
          code: "KEYFORM_VALUE_TYPE_MISMATCH",
          message: `Keyform "${kf.id}" property "${kf.property}" expects a [r, g, b, a] Color4 tuple`,
          targetId: kf.id,
        });
      } else if (!isFiniteColor4(kf.value)) {
        errors.push({
          severity: "error",
          code: "KEYFORM_VALUE_NON_FINITE",
          message: `Keyform "${kf.id}" property "${kf.property}" must contain finite numbers`,
          targetId: kf.id,
        });
      } else if (!isUnitColor4(kf.value)) {
        errors.push({
          severity: "error",
          code: "KEYFORM_VALUE_OUT_OF_RANGE",
          message: `Keyform "${kf.id}" property "${kf.property}" channels must lie within [0, 1]`,
          targetId: kf.id,
        });
      }
      if (targetNode && targetNode.type !== "mesh") {
        errors.push({
          severity: "error",
          code: "KEYFORM_INVALID_TARGET",
          message: `Keyform "${kf.id}" property "${kf.property}" requires a mesh target node, got "${targetNode.type}"`,
          targetId: kf.id,
        });
      }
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
    } else if (mod.type === "lip_sync") {
      checkNodeList(mod.mouthIds, "mouthIds");
      checkNodeList(mod.jawIds, "jawIds");
    }
  }

  // Physics checks
  const seenPhysicsIds = new Set<string>();
  for (const ph of project.physics) {
    if (seenPhysicsIds.has(ph.id)) {
      errors.push({
        severity: "error",
        code: "DUPLICATE_PHYSICS_ID",
        message: `Duplicate physics id "${ph.id}"`,
        targetId: ph.id,
      });
    }
    seenPhysicsIds.add(ph.id);

    if (!paramMap.has(ph.inputParamId) && !ph.inputParamId.startsWith("ParamPhysics_")) {
      warnings.push({
        severity: "warning",
        code: "PHYSICS_UNKNOWN_PARAM",
        message: `Physics "${ph.id}" inputParamId "${ph.inputParamId}" not listed in project.parameters`,
        targetId: ph.id,
      });
    }
    if (!paramMap.has(ph.outputParamId) && !ph.outputParamId.startsWith("ParamPhysics_")) {
      warnings.push({
        severity: "warning",
        code: "PHYSICS_UNKNOWN_PARAM",
        message: `Physics "${ph.id}" outputParamId "${ph.outputParamId}" not listed in project.parameters`,
        targetId: ph.id,
      });
    }
  }

  // Glue checks
  const seenGlueIds = new Set<string>();
  for (const glue of project.glue ?? []) {
    if (seenGlueIds.has(glue.id)) {
      errors.push({
        severity: "error",
        code: "DUPLICATE_GLUE_ID",
        message: `Duplicate glue id "${glue.id}"`,
        targetId: glue.id,
      });
    }
    seenGlueIds.add(glue.id);

    if (glue.meshAId === glue.meshBId) {
      errors.push({
        severity: "error",
        code: "GLUE_SELF",
        message: `Glue "${glue.id}" cannot bind mesh "${glue.meshAId}" to itself`,
        targetId: glue.id,
      });
    }

    const meshA = nodeMap.get(glue.meshAId);
    const meshB = nodeMap.get(glue.meshBId);

    if (!meshA || meshA.type !== "mesh") {
      errors.push({
        severity: "error",
        code: "GLUE_INVALID_TARGET",
        message: `Glue "${glue.id}" meshAId "${glue.meshAId}" is missing or not a mesh node`,
        targetId: glue.id,
      });
    }
    if (!meshB || meshB.type !== "mesh") {
      errors.push({
        severity: "error",
        code: "GLUE_INVALID_TARGET",
        message: `Glue "${glue.id}" meshBId "${glue.meshBId}" is missing or not a mesh node`,
        targetId: glue.id,
      });
    }

    const countA = meshA?.type === "mesh" ? getMeshVertexCount(meshA) : null;
    const countB = meshB?.type === "mesh" ? getMeshVertexCount(meshB) : null;
    for (const pair of glue.pairs) {
      if (
        (countA !== null && (pair.indexA < 0 || pair.indexA >= countA)) ||
        (countB !== null && (pair.indexB < 0 || pair.indexB >= countB))
      ) {
        errors.push({
          severity: "error",
          code: "GLUE_VERTEX_OUT_OF_RANGE",
          message: `Glue "${glue.id}" pair (${pair.indexA}, ${pair.indexB}) exceeds mesh vertex count`,
          targetId: glue.id,
        });
      }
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
