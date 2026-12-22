import { OpenRigProject, SmartModifier } from "@openrig/spec";
import { blinkModifierPlugin } from "./blink.js";
import { breathModifierPlugin } from "./breath.js";
import { hairSwayModifierPlugin } from "./hair_sway.js";
import { headParallaxModifierPlugin } from "./head_parallax.js";
import { lipSyncModifierPlugin } from "./lip_sync.js";
import { ModifierPlugin } from "./types.js";

const pluginList: ModifierPlugin<any>[] = [
  breathModifierPlugin,
  blinkModifierPlugin,
  hairSwayModifierPlugin,
  headParallaxModifierPlugin,
  lipSyncModifierPlugin,
];

const pluginMap = new Map<SmartModifier["type"], ModifierPlugin<any>>(
  pluginList.map((p) => [p.type, p]),
);

export function getBuiltinModifierPlugins(): ModifierPlugin<any>[] {
  return [...pluginList];
}

export function getModifierPlugin(type: SmartModifier["type"]): ModifierPlugin<any> | undefined {
  return pluginMap.get(type);
}

/**
 * Bakes a single SmartModifier permanently into standard parameters, deformers,
 * keyforms, and physics rigs on the project, removing the modifier entry.
 */
export function bakeModifier(project: OpenRigProject, modifierId: string): OpenRigProject {
  const mod = project.modifiers.find((m) => m.id === modifierId);
  if (!mod) {
    throw new Error(`Modifier not found: ${modifierId}`);
  }
  if (!mod.enabled) {
    throw new Error(`Cannot bake disabled modifier: ${modifierId}`);
  }
  const plugin = pluginMap.get(mod.type);
  if (!plugin) {
    throw new Error(`No plugin registered for modifier type: ${mod.type}`);
  }

  const next = structuredClone(project);
  const contrib = plugin.compile(next, mod);

  const paramIds = new Set(next.parameters.map((p) => p.id));
  for (const p of contrib.parameters) {
    if (!paramIds.has(p.id)) {
      next.parameters.push(p);
      paramIds.add(p.id);
    }
  }

  const nodeIds = new Set(next.nodes.map((n) => n.id));
  for (const n of contrib.nodes) {
    if (!nodeIds.has(n.id)) {
      next.nodes.push(n);
      nodeIds.add(n.id);
    }
  }

  if (contrib.reparent) {
    for (const [childId, parentId] of Object.entries(contrib.reparent)) {
      const target = next.nodes.find((n) => n.id === childId);
      if (target) target.parentId = parentId;
    }
  }

  const kfIds = new Set(next.keyforms.map((k) => k.id));
  for (const kf of contrib.keyforms) {
    if (!kfIds.has(kf.id)) {
      next.keyforms.push(kf);
      kfIds.add(kf.id);
    }
  }

  const phIds = new Set(next.physics.map((p) => p.id));
  for (const ph of contrib.physics) {
    if (!phIds.has(ph.id)) {
      next.physics.push(ph);
      phIds.add(ph.id);
    }
  }

  next.modifiers = next.modifiers.filter((m) => m.id !== modifierId);
  return next;
}
