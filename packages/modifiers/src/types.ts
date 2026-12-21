import { ModifierCompiler } from "@openrig/core";
import {
  KeyformBinding,
  OpenRigProject,
  ParameterDef,
  PhysicsRigDef,
  SceneNode,
  SmartModifier,
} from "@openrig/spec";

export interface CompiledModifierContribution {
  parameters: ParameterDef[];
  nodes: SceneNode[];
  keyforms: KeyformBinding[];
  physics: PhysicsRigDef[];
  reparent?: Record<string, string | null>;
}

export interface ModifierPlugin<T extends SmartModifier = SmartModifier> extends ModifierCompiler {
  readonly type: T["type"];
  readonly label: string;
  readonly description: string;
  compile(project: OpenRigProject, modifier: T): CompiledModifierContribution;
}
