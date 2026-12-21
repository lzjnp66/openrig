import { createIdentityWarpPoints } from "@openrig/core";
import { HairSwayModifier, KeyformBinding, SceneNode, Vec2, WarpDeformerNode } from "@openrig/spec";
import { ModifierPlugin } from "./types.js";

function computeSwayDeltas(
  cols: number,
  rows: number,
  anchorEdge: HairSwayModifier["anchorEdge"],
  amplitudePx: number,
  dir: number,
): Vec2[] {
  const deltas: Vec2[] = [];
  for (let r = 0; r < rows; r++) {
    const v = rows === 1 ? 0 : r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = cols === 1 ? 0 : c / (cols - 1);
      let weight = v;
      if (anchorEdge === "bottom") weight = 1 - v;
      else if (anchorEdge === "left") weight = u;
      else if (anchorEdge === "right") weight = 1 - u;

      // Quadratic falloff keeps the root rigidly pinned while tips arc gracefully
      const falloff = weight * weight;
      const arcLift = -Math.abs(dir) * falloff * Math.abs(amplitudePx) * 0.14;
      if (anchorEdge === "top" || anchorEdge === "bottom") {
        deltas.push([dir * amplitudePx * falloff, arcLift]);
      } else {
        deltas.push([arcLift, dir * amplitudePx * falloff]);
      }
    }
  }
  return deltas;
}

export const hairSwayModifierPlugin: ModifierPlugin<HairSwayModifier> = {
  type: "hair_sway",
  label: "发丝柔体飘动",
  description: "自动为目标图层包裹 Warp 变形笼并挂载弹簧阻尼风场物理",
  compile(project, mod) {
    const physParamId = `ParamPhysics_${mod.id}`;
    const parameters = [
      { id: "ParamWind", name: "微风强度", min: -1, max: 1, default: 0, group: "物理" },
      { id: physParamId, name: `物理摆动 (${mod.id})`, min: -2, max: 2, default: 0, group: "物理" },
    ];
    const nodes: SceneNode[] = [];
    const keyforms: KeyformBinding[] = [];
    const reparent: Record<string, string | null> = {};

    const physics = [
      {
        id: `phys_${mod.id}`,
        enabled: true,
        inputParamId: "ParamWind",
        outputParamId: physParamId,
        stiffness: mod.stiffness,
        damping: mod.damping,
        gravity: 0,
        windAmplitude: mod.windStrength * 0.35,
        windFrequency: 0.42 + mod.phaseOffset * 0.05,
        scale: 1,
      },
    ];

    for (const targetId of mod.targetIds) {
      const node = project.nodes.find((n) => n.id === targetId);
      if (!node || node.type !== "mesh") continue;
      const asset = project.assets[node.assetId];
      if (!asset) continue;

      const margin = Math.max(8, Math.abs(mod.amplitudePx) * 0.2);
      const bounds = {
        x: node.position[0] - margin,
        y: node.position[1] - margin,
        width: asset.width + margin * 2,
        height: asset.height + margin * 2,
      };
      const warpId = `warp_${mod.id}_${targetId}`;
      const warpNode: WarpDeformerNode = {
        id: warpId,
        type: "warp_deformer",
        name: `${node.name} 飘动笼`,
        parentId: node.parentId,
        bounds,
        cols: mod.cols,
        rows: mod.rows,
        interpolation: mod.cols >= 4 && mod.rows >= 4 ? "bicubic" : "bilinear",
        controlPoints: createIdentityWarpPoints(bounds, mod.cols, mod.rows),
      };

      nodes.push(warpNode);
      reparent[targetId] = warpId;

      keyforms.push(
        {
          id: `${warpId}_kf_neg`,
          targetId: warpId,
          property: "warp_deltas",
          coords: { [physParamId]: -1 },
          value: computeSwayDeltas(mod.cols, mod.rows, mod.anchorEdge, mod.amplitudePx, -1),
        },
        {
          id: `${warpId}_kf_zero`,
          targetId: warpId,
          property: "warp_deltas",
          coords: { [physParamId]: 0 },
          value: computeSwayDeltas(mod.cols, mod.rows, mod.anchorEdge, mod.amplitudePx, 0),
        },
        {
          id: `${warpId}_kf_pos`,
          targetId: warpId,
          property: "warp_deltas",
          coords: { [physParamId]: 1 },
          value: computeSwayDeltas(mod.cols, mod.rows, mod.anchorEdge, mod.amplitudePx, 1),
        },
      );
    }

    return { parameters, nodes, keyforms, physics, reparent };
  },
};
