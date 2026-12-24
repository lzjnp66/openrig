import {
  MeshNode,
  OpenRigProject,
  ParameterDef,
  SceneOp,
  SemanticRole,
  SmartModifier,
  Vec2,
} from "@openrig/spec";

const ROLE_DEFAULTS: Record<Exclude<SemanticRole, "custom">, { zDepth: number; pivot: Vec2 }> = {
  bg: { zDepth: -0.9, pivot: [0.5, 0.5] },
  hair_back: { zDepth: -0.45, pivot: [0.5, 0.14] },
  body: { zDepth: -0.1, pivot: [0.5, 0.85] },
  neck: { zDepth: -0.05, pivot: [0.5, 0.85] },
  head: { zDepth: 0.05, pivot: [0.5, 0.88] },
  ear_l: { zDepth: -0.02, pivot: [0.85, 0.5] },
  ear_r: { zDepth: -0.02, pivot: [0.15, 0.5] },
  eye_white_l: { zDepth: 0.25, pivot: [0.5, 0.2] },
  eye_white_r: { zDepth: 0.25, pivot: [0.5, 0.2] },
  pupil_l: { zDepth: 0.4, pivot: [0.5, 0.5] },
  pupil_r: { zDepth: 0.4, pivot: [0.5, 0.5] },
  eyelid_l: { zDepth: 0.35, pivot: [0.5, 0.5] },
  eyelid_r: { zDepth: 0.35, pivot: [0.5, 0.5] },
  eyebrow_l: { zDepth: 0.38, pivot: [0.5, 0.5] },
  eyebrow_r: { zDepth: 0.38, pivot: [0.5, 0.5] },
  mouth: { zDepth: 0.22, pivot: [0.5, 0.5] },
  hair_front_l: { zDepth: 0.6, pivot: [0.65, 0.08] },
  hair_front_r: { zDepth: 0.6, pivot: [0.35, 0.08] },
  hair_front_c: { zDepth: 0.62, pivot: [0.5, 0.08] },
  accessory: { zDepth: 0.7, pivot: [0.5, 0.5] },
};

const HEAD_CHILD_ROLES = new Set<SemanticRole>([
  "ear_l",
  "ear_r",
  "eye_white_l",
  "eye_white_r",
  "pupil_l",
  "pupil_r",
  "eyelid_l",
  "eyelid_r",
  "eyebrow_l",
  "eyebrow_r",
  "mouth",
  "hair_front_l",
  "hair_front_r",
  "hair_front_c",
]);

const PARALLAX_AFFECTED_ROLES = new Set<SemanticRole>([
  "hair_back",
  "ear_l",
  "ear_r",
  "eye_white_l",
  "eye_white_r",
  "eyelid_l",
  "eyelid_r",
  "eyebrow_l",
  "eyebrow_r",
  "mouth",
  "hair_front_l",
  "hair_front_r",
  "hair_front_c",
  "accessory",
]);

const PARAM_DEFS: Record<string, ParameterDef> = {
  ParamAngleX: { id: "ParamAngleX", name: "转头 X", min: -30, max: 30, default: 0, group: "头部" },
  ParamAngleY: { id: "ParamAngleY", name: "转头 Y", min: -30, max: 30, default: 0, group: "头部" },
  ParamAngleZ: { id: "ParamAngleZ", name: "歪头 Z", min: -30, max: 30, default: 0, group: "头部" },
  ParamBreath: { id: "ParamBreath", name: "呼吸", min: 0, max: 1, default: 0, group: "待机" },
  ParamEyeLOpen: { id: "ParamEyeLOpen", name: "左眼开合", min: 0, max: 1, default: 1, group: "眼部" },
  ParamEyeROpen: { id: "ParamEyeROpen", name: "右眼开合", min: 0, max: 1, default: 1, group: "眼部" },
  ParamEyeBallX: { id: "ParamEyeBallX", name: "眼球 X", min: -1, max: 1, default: 0, group: "眼部" },
  ParamEyeBallY: { id: "ParamEyeBallY", name: "眼球 Y", min: -1, max: 1, default: 0, group: "眼部" },
  ParamWind: { id: "ParamWind", name: "微风强度", min: -1, max: 1, default: 0, group: "物理" },
  ParamMouthOpenY: { id: "ParamMouthOpenY", name: "张嘴", min: 0, max: 1, default: 0, group: "口型" },
  ParamMouthForm: { id: "ParamMouthForm", name: "嘴型微笑", min: -1, max: 1, default: 0, group: "口型" },
};

function tokenizeAscii(raw: string): string[] {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function detectSide(layerName: string): "l" | "r" | null {
  const hasZhLeft = layerName.includes("左");
  const hasZhRight = layerName.includes("右");
  if (hasZhLeft && !hasZhRight) return "l";
  if (hasZhRight && !hasZhLeft) return "r";

  const tokens = tokenizeAscii(layerName);
  const hasEnLeft = tokens.includes("l") || tokens.includes("left");
  const hasEnRight = tokens.includes("r") || tokens.includes("right");
  if (hasEnLeft && !hasEnRight) return "l";
  if (hasEnRight && !hasEnLeft) return "r";

  return null;
}

function hasAnyToken(tokens: string[], candidates: string[]): boolean {
  return candidates.some((c) => tokens.includes(c));
}

/**
 * Heuristically infers a semantic role from a bilingual (EN/ZH) layer name.
 */
export function inferSemanticRole(layerName: string): SemanticRole {
  const raw = layerName.trim();
  if (!raw) return "custom";

  const lower = raw.toLowerCase();
  const tokens = tokenizeAscii(raw);
  const side = detectSide(raw);

  // 1. Background
  if (
    hasAnyToken(tokens, ["bg", "background", "backdrop", "halo"]) ||
    /背景|光环|底图|バック/.test(raw)
  ) {
    return "bg";
  }

  // 2. Accessories (checked before head/ear/hair so "headband" / "hairpin" / "earring" map cleanly)
  if (
    hasAnyToken(tokens, [
      "accessory",
      "acc",
      "ribbon",
      "bow",
      "hat",
      "glasses",
      "headband",
      "headphone",
      "headphones",
      "earring",
      "earrings",
      "hairpin",
      "choker",
      "necklace",
      "scarf",
      "horn",
      "horns",
      "wing",
      "wings",
      "tail",
    ]) ||
    /饰品|配饰|发饰|蝴蝶结|帽子|眼镜|耳机|耳环|发卡|项链|围巾|翅膀|兽耳|リボン|メガネ|アクセ|髪飾り/.test(raw)
  ) {
    return "accessory";
  }

  // 3. Back hair (before generic hair / front hair)
  if (
    lower.includes("hair_back") ||
    lower.includes("back_hair") ||
    lower.includes("rear_hair") ||
    (hasAnyToken(tokens, ["hair"]) && hasAnyToken(tokens, ["back", "rear"])) ||
    hasAnyToken(tokens, ["ponytail", "twintail"]) ||
    /后发|背发|后头发|马尾|双马尾|披发|後ろ髪|後髪|ツインテ|ポニテ/.test(raw)
  ) {
    return "hair_back";
  }

  // 4. Front hair
  if (
    lower.includes("hair_front") ||
    lower.includes("front_hair") ||
    lower.includes("side_hair") ||
    (hasAnyToken(tokens, ["hair"]) && hasAnyToken(tokens, ["front", "side", "bang", "bangs"])) ||
    hasAnyToken(tokens, ["bang", "bangs", "ahoge", "sidelock", "sidelocks"]) ||
    /前发|刘海|鬓角|侧发|呆毛|侧刘海|八字刘海|前髪|横髪|もみあげ|アホ毛/.test(raw)
  ) {
    if (side === "l") return "hair_front_l";
    if (side === "r") return "hair_front_r";
    return "hair_front_c";
  }

  // Generic hair fallback -> hair_front_c / _l / _r
  if (hasAnyToken(tokens, ["hair"]) || /头发|发丝|髪/.test(raw)) {
    if (side === "l") return "hair_front_l";
    if (side === "r") return "hair_front_r";
    return "hair_front_c";
  }

  // 5. Composite face+brow label (e.g. "脸部与眉毛") -> head
  if (/脸|面部|头部|顔/.test(raw) && /眉|まゆ/.test(raw)) {
    return "head";
  }

  // 6. Eyebrows (before eye)
  if (hasAnyToken(tokens, ["eyebrow", "eyebrows", "brow", "brows"]) || /眉毛|眉宇|眉|まゆ/.test(raw)) {
    return side === "r" ? "eyebrow_r" : "eyebrow_l";
  }

  // 7. Eyelids / Eyelashes (before eye)
  if (
    hasAnyToken(tokens, ["eyelid", "eyelids", "eyelash", "eyelashes", "lash", "lashes", "lid"]) ||
    (hasAnyToken(tokens, ["eye"]) && hasAnyToken(tokens, ["lid", "lash"])) ||
    /眼睑|眼皮|睫毛|眼线|双眼皮|上睫毛|下睫毛|まつげ|まつ毛|まぶた/.test(raw)
  ) {
    return side === "r" ? "eyelid_r" : "eyelid_l";
  }

  // 8. Pupils / Iris / Eye Highlights (before eye_white)
  if (
    hasAnyToken(tokens, ["pupil", "pupils", "iris", "irises"]) ||
    /(eye|瞳|目).*(highlight|高光|ハイライト)|(highlight|高光|ハイライト).*(eye|瞳|目)/i.test(raw) ||
    /瞳孔|眼瞳|虹膜|眼珠|瞳|黒目/.test(raw)
  ) {
    return side === "r" ? "pupil_r" : "pupil_l";
  }

  // 9. Eye white / sclera
  if (
    lower.includes("eye_white") ||
    lower.includes("eyewhite") ||
    hasAnyToken(tokens, ["sclera", "eyeball", "eye", "eyes"]) ||
    (hasAnyToken(tokens, ["eye"]) && hasAnyToken(tokens, ["white", "base"])) ||
    /眼白|白眼|巩膜|眼睛|白目|目白/.test(raw)
  ) {
    return side === "r" ? "eye_white_r" : "eye_white_l";
  }

  // 10. Ears
  if (hasAnyToken(tokens, ["ear", "ears"]) || /耳朵|耳|みみ/.test(raw)) {
    return side === "r" ? "ear_r" : "ear_l";
  }

  // 11. Mouth / Lips / Jaw
  if (
    hasAnyToken(tokens, ["mouth", "lip", "lips", "jaw", "chin", "tongue", "teeth"]) ||
    /嘴巴|嘴唇|嘴|唇|口型|口腔|上唇|下唇|嘴角|口内|舌头|舌|牙齿|歯|くち|下巴|下颌/.test(raw) ||
    raw === "口"
  ) {
    return "mouth";
  }

  // 12. Neck
  if (hasAnyToken(tokens, ["neck"]) || /脖子|颈部|颈|首/.test(raw)) {
    return "neck";
  }

  // 13. Body / Clothing
  if (
    hasAnyToken(tokens, [
      "body",
      "torso",
      "chest",
      "clothes",
      "cloth",
      "shirt",
      "uniform",
      "dress",
      "shoulder",
      "shoulders",
      "collar",
    ]) ||
    /身体|躯干|衣服|服装|水手服|上衣|胸部|肩膀|裙|胴体|上半身|下半身|胴/.test(raw) ||
    /^(体|服)$/.test(raw)
  ) {
    return "body";
  }

  // 14. Head / Face
  if (
    hasAnyToken(tokens, ["head", "face", "skin"]) ||
    /头部|脸部|面部|面颊|脸蛋|脸|头|顔|輪郭/.test(raw)
  ) {
    return "head";
  }

  return "custom";
}

function sameVec2(a: Vec2, b: Vec2): boolean {
  return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
}

function sameStringArray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Generates non-destructive SceneOps to infer semantic roles, build head/clip hierarchy,
 * configure zDepth & pivots, and attach matching SmartModifiers for roles present in the project.
 */
export function suggestAutoRigOps(project: OpenRigProject): SceneOp[] {
  const ops: SceneOp[] = [];
  const meshNodes = project.nodes.filter((n): n is MeshNode => n.type === "mesh");

  // 1. Resolve effective semantic role per mesh node
  const effectiveRoles = new Map<string, SemanticRole>();
  const nodesByRole = new Map<SemanticRole, string[]>();

  for (const node of meshNodes) {
    const inferred = inferSemanticRole(node.name);
    const role: SemanticRole =
      node.semanticRole && node.semanticRole !== "custom" ? node.semanticRole : inferred;
    effectiveRoles.set(node.id, role);
    const list = nodesByRole.get(role) ?? [];
    list.push(node.id);
    nodesByRole.set(role, list);

    if (node.semanticRole !== role) {
      ops.push({ op: "set_role", nodeId: node.id, semanticRole: role });
    }
  }

  const getRoleIds = (role: SemanticRole): string[] => nodesByRole.get(role) ?? [];

  // 2. Detect head node (mesh with role "head", or fallback to node id/name matching "head")
  const headMeshId = getRoleIds("head")[0];
  const headNode =
    (headMeshId ? project.nodes.find((n) => n.id === headMeshId) : undefined) ??
    project.nodes.find(
      (n) => n.id === "head" || inferSemanticRole(n.name) === "head",
    );

  // 3. Parent facial features & front hair under detected head node,
  //    then fixed-point parent unparented layers clipped solely to head/head-descendants.
  if (headNode) {
    const effectiveParents = new Map<string, string | null>();
    for (const n of project.nodes) effectiveParents.set(n.id, n.parentId);

    const isHeadOrDescendant = (id: string): boolean => {
      const seen = new Set<string>();
      let cur: string | null | undefined = id;
      while (cur && !seen.has(cur)) {
        if (cur === headNode.id) return true;
        seen.add(cur);
        cur = effectiveParents.get(cur);
      }
      return false;
    };

    const createsCycle = (nodeId: string, parentId: string): boolean => {
      const seen = new Set<string>();
      let cur: string | null | undefined = parentId;
      while (cur && !seen.has(cur)) {
        if (cur === nodeId) return true;
        seen.add(cur);
        cur = effectiveParents.get(cur);
      }
      return false;
    };

    for (const node of meshNodes) {
      const role = effectiveRoles.get(node.id) ?? "custom";
      if (
        HEAD_CHILD_ROLES.has(role) &&
        node.id !== headNode.id &&
        effectiveParents.get(node.id) !== headNode.id &&
        !createsCycle(node.id, headNode.id)
      ) {
        effectiveParents.set(node.id, headNode.id);
        ops.push({ op: "set_parent", nodeId: node.id, parentId: headNode.id });
      }
    }

    let changed = true;
    while (changed) {
      changed = false;
      for (const node of meshNodes) {
        if (node.id === headNode.id) continue;
        if (effectiveParents.get(node.id) !== null) continue;
        const targets = node.clipTo?.targetIds;
        if (!targets || targets.length === 0) continue;
        if (targets.every((tid) => isHeadOrDescendant(tid)) && !createsCycle(node.id, headNode.id)) {
          effectiveParents.set(node.id, headNode.id);
          ops.push({ op: "set_parent", nodeId: node.id, parentId: headNode.id });
          changed = true;
        }
      }
    }
  }

  // 4. Clip pupils to matching eye whites (left/right)
  const eyeWhiteLIds = getRoleIds("eye_white_l");
  const eyeWhiteRIds = getRoleIds("eye_white_r");
  for (const node of meshNodes) {
    const role = effectiveRoles.get(node.id) ?? "custom";
    if (role === "pupil_l" && eyeWhiteLIds.length > 0) {
      if (!node.clipTo || !sameStringArray(node.clipTo.targetIds, eyeWhiteLIds)) {
        ops.push({
          op: "set_clip",
          nodeId: node.id,
          clipTo: { targetIds: [...eyeWhiteLIds] },
        });
      }
    } else if (role === "pupil_r" && eyeWhiteRIds.length > 0) {
      if (!node.clipTo || !sameStringArray(node.clipTo.targetIds, eyeWhiteRIds)) {
        ops.push({
          op: "set_clip",
          nodeId: node.id,
          clipTo: { targetIds: [...eyeWhiteRIds] },
        });
      }
    }
  }

  // 5. Assign sensible zDepth & pivot for recognized roles
  for (const node of meshNodes) {
    const role = effectiveRoles.get(node.id) ?? "custom";
    if (role === "custom") continue;
    const defaults = ROLE_DEFAULTS[role];
    if (node.zDepth !== defaults.zDepth) {
      ops.push({ op: "set_z_depth", nodeId: node.id, zDepth: defaults.zDepth });
    }
    if (!sameVec2(node.pivot, defaults.pivot)) {
      ops.push({ op: "set_pivot", nodeId: node.id, pivot: [...defaults.pivot] });
    }
  }

  // 6. Upsert SmartModifiers & required parameters only for roles actually present
  const existingParamIds = new Set(project.parameters.map((p) => p.id));
  const ensureParam = (paramId: string) => {
    if (!existingParamIds.has(paramId) && PARAM_DEFS[paramId]) {
      existingParamIds.add(paramId);
      ops.push({ op: "upsert_parameter", parameter: { ...PARAM_DEFS[paramId] } });
    }
  };
  const existingModifiersById = new Map(project.modifiers.map((m) => [m.id, m]));
  const upsertModifierIfChanged = (mod: SmartModifier) => {
    const existing = existingModifiersById.get(mod.id);
    if (!existing || JSON.stringify(existing) !== JSON.stringify(mod)) {
      ops.push({ op: "upsert_modifier", modifier: mod });
    }
  };

  const bodyIds = getRoleIds("body");
  const headIds = headNode ? [headNode.id] : [];
  if (bodyIds.length > 0 || headIds.length > 0) {
    ensureParam("ParamBreath");
    const breathMod: SmartModifier = {
      id: "mod_breath",
      type: "breath",
      enabled: true,
      bodyIds,
      headIds,
      amplitudeY: 7,
      scaleAmp: 0.018,
      periodSec: 3.4,
    };
    upsertModifierIfChanged(breathMod);
  }

  const leftEyeIds = [...getRoleIds("eye_white_l"), ...getRoleIds("pupil_l")];
  const rightEyeIds = [...getRoleIds("eye_white_r"), ...getRoleIds("pupil_r")];
  const leftEyelidIds = getRoleIds("eyelid_l");
  const rightEyelidIds = getRoleIds("eyelid_r");
  if (
    leftEyeIds.length > 0 ||
    rightEyeIds.length > 0 ||
    leftEyelidIds.length > 0 ||
    rightEyelidIds.length > 0
  ) {
    if (leftEyeIds.length > 0 || leftEyelidIds.length > 0) ensureParam("ParamEyeLOpen");
    if (rightEyeIds.length > 0 || rightEyelidIds.length > 0) ensureParam("ParamEyeROpen");
    const blinkMod: SmartModifier = {
      id: "mod_blink",
      type: "blink",
      enabled: true,
      leftEyeIds,
      rightEyeIds,
      leftEyelidIds,
      rightEyelidIds,
      mode: "squash",
      autoIntervalSec: 3.6,
      blinkDurationSec: 0.18,
    };
    upsertModifierIfChanged(blinkMod);
  }

  const hairIds = [
    ...getRoleIds("hair_back"),
    ...getRoleIds("hair_front_l"),
    ...getRoleIds("hair_front_r"),
    ...getRoleIds("hair_front_c"),
  ];
  if (hairIds.length > 0) {
    ensureParam("ParamWind");
    const hairMod: SmartModifier = {
      id: "mod_hair_sway",
      type: "hair_sway",
      enabled: true,
      targetIds: hairIds,
      anchorEdge: "top",
      amplitudePx: 26,
      stiffness: 24,
      damping: 3.8,
      windStrength: 0.55,
      phaseOffset: 0,
      cols: 3,
      rows: 4,
    };
    upsertModifierIfChanged(hairMod);
  }

  if (headNode) {
    const pupilIds = [...getRoleIds("pupil_l"), ...getRoleIds("pupil_r")];
    const affectedIds = meshNodes
      .filter((n) => {
        if (n.id === headNode.id) return false;
        const role = effectiveRoles.get(n.id) ?? "custom";
        return PARALLAX_AFFECTED_ROLES.has(role);
      })
      .map((n) => n.id);

    ensureParam("ParamAngleX");
    ensureParam("ParamAngleY");
    ensureParam("ParamAngleZ");
    if (pupilIds.length > 0) {
      ensureParam("ParamEyeBallX");
      ensureParam("ParamEyeBallY");
    }
    const parallaxMod: SmartModifier = {
      id: "mod_head_parallax",
      type: "head_parallax",
      enabled: true,
      headNodeId: headNode.id,
      affectedIds,
      rangeX: 18,
      rangeY: 11,
      tiltDeg: 5.5,
      pupilIds,
      pupilRangePx: 11,
    };
    upsertModifierIfChanged(parallaxMod);
  }

  const allMouthNodes = getRoleIds("mouth")
    .map((id) => meshNodes.find((n) => n.id === id))
    .filter((n): n is MeshNode => Boolean(n));
  if (allMouthNodes.length > 0) {
    const jawPattern = /\b(jaw|chin)\b|下巴|下颌/i;
    const jawCandidates = allMouthNodes.filter((n) => jawPattern.test(n.name));
    const nonJawCandidates = allMouthNodes.filter((n) => !jawPattern.test(n.name));
    const mouthIds =
      nonJawCandidates.length > 0
        ? nonJawCandidates.map((n) => n.id)
        : allMouthNodes.map((n) => n.id);
    const jawIds =
      nonJawCandidates.length > 0 ? jawCandidates.map((n) => n.id) : [];

    ensureParam("ParamMouthOpenY");
    ensureParam("ParamMouthForm");
    const lipSyncMod: SmartModifier = {
      id: "mod_lip_sync",
      type: "lip_sync",
      enabled: true,
      mouthIds,
      jawIds,
      openScaleY: 1.65,
      openOffsetY: 4,
      smileScaleX: 1.14,
      smileOffsetY: -2.5,
      jawDropPx: 6,
    };
    upsertModifierIfChanged(lipSyncMod);
  }

  return ops;
}
