import { KeyformBinding, LipSyncModifier } from "@openrig/spec";
import { ModifierPlugin } from "./types.js";

export const lipSyncModifierPlugin: ModifierPlugin<LipSyncModifier> = {
  type: "lip_sync",
  label: "口型同步",
  description: "根据张嘴开合度与嘴型微笑/瘪嘴参数自动驱动嘴部缩放位移与下巴联动",
  compile(_project, mod) {
    const parameters = [
      { id: "ParamMouthOpenY", name: "张嘴", min: 0, max: 1, default: 0, group: "口型" },
      { id: "ParamMouthForm", name: "嘴型", min: -1, max: 1, default: 0, group: "口型" },
    ];
    const keyforms: KeyformBinding[] = [];

    const openStates: Array<{ open: 0 | 1; tag: string }> = [
      { open: 0, tag: "0" },
      { open: 1, tag: "1" },
    ];
    const formStates: Array<{ form: -1 | 0 | 1; tag: string }> = [
      { form: -1, tag: "neg" },
      { form: 0, tag: "0" },
      { form: 1, tag: "pos" },
    ];

    for (const id of mod.mouthIds) {
      for (const { open, tag: openTag } of openStates) {
        for (const { form, tag: formTag } of formStates) {
          let sx = 1;
          let sy = open === 1 ? mod.openScaleY : 1;
          if (form === 1) {
            sx = mod.smileScaleX;
            sy = open === 1 ? mod.openScaleY : 0.92;
          } else if (form === -1) {
            sx = 0.92;
            sy = open === 1 ? mod.openScaleY * 0.95 : 0.95;
          }

          const oy = open === 1 ? mod.openOffsetY : 0;
          const fy =
            form === 1
              ? mod.smileOffsetY
              : form === -1
                ? -mod.smileOffsetY * 0.6
                : 0;

          keyforms.push(
            {
              id: `${mod.id}_mouth_sc_${openTag}_${formTag}_${id}`,
              targetId: id,
              property: "scale",
              coords: { ParamMouthOpenY: open, ParamMouthForm: form },
              value: [sx, sy],
            },
            {
              id: `${mod.id}_mouth_pos_${openTag}_${formTag}_${id}`,
              targetId: id,
              property: "position",
              coords: { ParamMouthOpenY: open, ParamMouthForm: form },
              value: [0, oy + fy],
            },
          );
        }
      }
    }

    for (const id of mod.jawIds) {
      keyforms.push(
        {
          id: `${mod.id}_jaw_pos_0_${id}`,
          targetId: id,
          property: "position",
          coords: { ParamMouthOpenY: 0 },
          value: [0, 0],
        },
        {
          id: `${mod.id}_jaw_pos_1_${id}`,
          targetId: id,
          property: "position",
          coords: { ParamMouthOpenY: 1 },
          value: [0, mod.jawDropPx],
        },
      );
    }

    return { parameters, nodes: [], keyforms, physics: [] };
  },
};
