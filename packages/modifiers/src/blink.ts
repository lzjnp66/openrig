import { BlinkModifier, KeyformBinding } from "@openrig/spec";
import { ModifierPlugin } from "./types.js";

export const blinkModifierPlugin: ModifierPlugin<BlinkModifier> = {
  type: "blink",
  label: "自动眨眼",
  description: "通过压扁/裁剪眼部图层与下压眼睑实现自然眨眼",
  compile(_project, mod) {
    const parameters = [
      { id: "ParamEyeLOpen", name: "左眼开合", min: 0, max: 1, default: 1, group: "眼部" },
      { id: "ParamEyeROpen", name: "右眼开合", min: 0, max: 1, default: 1, group: "眼部" },
    ];
    const keyforms: KeyformBinding[] = [];

    const bindEyeSide = (
      paramId: string,
      eyeIds: string[],
      eyelidIds: string[],
      prefix: string,
    ) => {
      for (const id of eyeIds) {
        keyforms.push(
          {
            id: `${mod.id}_${prefix}_sc_0_${id}`,
            targetId: id,
            property: "scale" as const,
            coords: { [paramId]: 0 },
            value: [1, 0.04] as [number, number],
          },
          {
            id: `${mod.id}_${prefix}_sc_1_${id}`,
            targetId: id,
            property: "scale" as const,
            coords: { [paramId]: 1 },
            value: [1, 1] as [number, number],
          },
          {
            id: `${mod.id}_${prefix}_op_0_${id}`,
            targetId: id,
            property: "opacity" as const,
            coords: { [paramId]: 0 },
            value: mod.mode === "clip" ? 0 : 0.15,
          },
          {
            id: `${mod.id}_${prefix}_op_1_${id}`,
            targetId: id,
            property: "opacity" as const,
            coords: { [paramId]: 1 },
            value: 1,
          },
        );
      }
      for (const id of eyelidIds) {
        keyforms.push(
          {
            id: `${mod.id}_${prefix}_lid_pos_0_${id}`,
            targetId: id,
            property: "position" as const,
            coords: { [paramId]: 0 },
            value: [0, 14] as [number, number],
          },
          {
            id: `${mod.id}_${prefix}_lid_pos_1_${id}`,
            targetId: id,
            property: "position" as const,
            coords: { [paramId]: 1 },
            value: [0, 0] as [number, number],
          },
          {
            id: `${mod.id}_${prefix}_lid_sc_0_${id}`,
            targetId: id,
            property: "scale" as const,
            coords: { [paramId]: 0 },
            value: [1.04, 0.82] as [number, number],
          },
          {
            id: `${mod.id}_${prefix}_lid_sc_1_${id}`,
            targetId: id,
            property: "scale" as const,
            coords: { [paramId]: 1 },
            value: [1, 1] as [number, number],
          },
        );
      }
    };

    bindEyeSide("ParamEyeLOpen", mod.leftEyeIds, mod.leftEyelidIds, "L");
    bindEyeSide("ParamEyeROpen", mod.rightEyeIds, mod.rightEyelidIds, "R");

    return { parameters, nodes: [], keyforms, physics: [] };
  },
};
