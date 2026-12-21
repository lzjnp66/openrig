import { BreathModifier, KeyformBinding } from "@openrig/spec";
import { ModifierPlugin } from "./types.js";

export const breathModifierPlugin: ModifierPlugin<BreathModifier> = {
  type: "breath",
  label: "呼吸起伏",
  description: "为身体与头部挂载平滑的呼吸位移和轻微缩放起伏",
  compile(_project, mod) {
    const parameters = [
      { id: "ParamBreath", name: "呼吸", min: 0, max: 1, default: 0, group: "待机" },
    ];
    const keyforms: KeyformBinding[] = [];

    for (const id of mod.bodyIds) {
      keyforms.push(
        {
          id: `${mod.id}_body_pos_0_${id}`,
          targetId: id,
          property: "position" as const,
          coords: { ParamBreath: 0 },
          value: [0, 0] as [number, number],
        },
        {
          id: `${mod.id}_body_pos_1_${id}`,
          targetId: id,
          property: "position" as const,
          coords: { ParamBreath: 1 },
          value: [0, -mod.amplitudeY] as [number, number],
        },
        {
          id: `${mod.id}_body_sc_0_${id}`,
          targetId: id,
          property: "scale" as const,
          coords: { ParamBreath: 0 },
          value: [1, 1] as [number, number],
        },
        {
          id: `${mod.id}_body_sc_1_${id}`,
          targetId: id,
          property: "scale" as const,
          coords: { ParamBreath: 1 },
          value: [1 + mod.scaleAmp * 0.5, 1 + mod.scaleAmp] as [number, number],
        },
      );
    }

    for (const id of mod.headIds) {
      keyforms.push(
        {
          id: `${mod.id}_head_pos_0_${id}`,
          targetId: id,
          property: "position" as const,
          coords: { ParamBreath: 0 },
          value: [0, 0] as [number, number],
        },
        {
          id: `${mod.id}_head_pos_1_${id}`,
          targetId: id,
          property: "position" as const,
          coords: { ParamBreath: 1 },
          value: [0, -mod.amplitudeY * 1.15] as [number, number],
        },
      );
    }

    return { parameters, nodes: [], keyforms, physics: [] };
  },
};
