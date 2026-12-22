import { HeadParallaxModifier, KeyformBinding } from "@openrig/spec";
import { ModifierPlugin } from "./types.js";

export const headParallaxModifierPlugin: ModifierPlugin<HeadParallaxModifier> = {
  type: "head_parallax",
  label: "伪 2.5D 视线视差",
  description: "按图层景深 zDepth 自动生成转头位移、头部倾角与瞳孔视线追踪",
  compile(project, mod) {
    const parameters = [
      { id: "ParamAngleX", name: "转头 X", min: -30, max: 30, default: 0, group: "头部" },
      { id: "ParamAngleY", name: "转头 Y", min: -30, max: 30, default: 0, group: "头部" },
    ];
    const keyforms: KeyformBinding[] = [];

    // Head subtle roll and lift
    const headNode = project.nodes.find((n) => n.id === mod.headNodeId);
    if (headNode && (headNode.type === "mesh" || headNode.type === "rotation_deformer")) {
      keyforms.push(
        {
          id: `${mod.id}_head_rot_l`,
          targetId: headNode.id,
          property: "rotation",
          coords: { ParamAngleX: -30 },
          value: -mod.tiltDeg,
        },
        {
          id: `${mod.id}_head_rot_0`,
          targetId: headNode.id,
          property: "rotation",
          coords: { ParamAngleX: 0 },
          value: 0,
        },
        {
          id: `${mod.id}_head_rot_r`,
          targetId: headNode.id,
          property: "rotation",
          coords: { ParamAngleX: 30 },
          value: mod.tiltDeg,
        },
        {
          id: `${mod.id}_head_pos_tl`,
          targetId: headNode.id,
          property: "position",
          coords: { ParamAngleX: -30, ParamAngleY: -30 },
          value: [-mod.rangeX * 0.25, -mod.rangeY * 0.3],
        },
        {
          id: `${mod.id}_head_pos_tr`,
          targetId: headNode.id,
          property: "position",
          coords: { ParamAngleX: 30, ParamAngleY: -30 },
          value: [mod.rangeX * 0.25, -mod.rangeY * 0.3],
        },
        {
          id: `${mod.id}_head_pos_bl`,
          targetId: headNode.id,
          property: "position",
          coords: { ParamAngleX: -30, ParamAngleY: 30 },
          value: [-mod.rangeX * 0.25, mod.rangeY * 0.3],
        },
        {
          id: `${mod.id}_head_pos_br`,
          targetId: headNode.id,
          property: "position",
          coords: { ParamAngleX: 30, ParamAngleY: 30 },
          value: [mod.rangeX * 0.25, mod.rangeY * 0.3],
        },
      );
    }

    // Depth-weighted parallax displacement across affected layers
    for (const id of mod.affectedIds) {
      const node = project.nodes.find((n) => n.id === id);
      if (!node || node.type !== "mesh") continue;
      const dx = mod.rangeX * node.zDepth;
      const dy = mod.rangeY * node.zDepth;
      keyforms.push(
        {
          id: `${mod.id}_plx_tl_${id}`,
          targetId: id,
          property: "position",
          coords: { ParamAngleX: -30, ParamAngleY: -30 },
          value: [-dx, -dy],
        },
        {
          id: `${mod.id}_plx_tr_${id}`,
          targetId: id,
          property: "position",
          coords: { ParamAngleX: 30, ParamAngleY: -30 },
          value: [dx, -dy],
        },
        {
          id: `${mod.id}_plx_bl_${id}`,
          targetId: id,
          property: "position",
          coords: { ParamAngleX: -30, ParamAngleY: 30 },
          value: [-dx, dy],
        },
        {
          id: `${mod.id}_plx_br_${id}`,
          targetId: id,
          property: "position",
          coords: { ParamAngleX: 30, ParamAngleY: 30 },
          value: [dx, dy],
        },
      );
    }

    // Direct eye gaze tracking on pupils
    for (const id of mod.pupilIds) {
      const node = project.nodes.find((n) => n.id === id);
      if (!node || node.type !== "mesh") continue;
      const px = mod.pupilRangePx;
      const py = mod.pupilRangePx * 0.65;
      keyforms.push(
        {
          id: `${mod.id}_eye_tl_${id}`,
          targetId: id,
          property: "position",
          coords: { ParamAngleX: -30, ParamAngleY: -30 },
          value: [-px, -py],
        },
        {
          id: `${mod.id}_eye_tr_${id}`,
          targetId: id,
          property: "position",
          coords: { ParamAngleX: 30, ParamAngleY: -30 },
          value: [px, -py],
        },
        {
          id: `${mod.id}_eye_bl_${id}`,
          targetId: id,
          property: "position",
          coords: { ParamAngleX: -30, ParamAngleY: 30 },
          value: [-px, py],
        },
        {
          id: `${mod.id}_eye_br_${id}`,
          targetId: id,
          property: "position",
          coords: { ParamAngleX: 30, ParamAngleY: 30 },
          value: [px, py],
        },
      );
    }

    return { parameters, nodes: [], keyforms, physics: [] };
  },
};
