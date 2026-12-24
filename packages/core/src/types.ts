import {
  Color4,
  KeyformBinding,
  OpenRigProject,
  ParameterDef,
  PhysicsRigDef,
  SceneNode,
  SmartModifier,
  Vec2,
} from "@openrig/spec";

export interface ModifierCompiler {
  readonly type: SmartModifier["type"];
  compile(project: OpenRigProject, modifier: SmartModifier): {
    parameters: ParameterDef[];
    nodes: SceneNode[];
    keyforms: KeyformBinding[];
    physics: PhysicsRigDef[];
    reparent?: Record<string, string | null>;
  };
}

export interface EvaluatedMesh {
  nodeId: string;
  name: string;
  assetId: string;
  drawOrder: number;
  opacity: number;
  visible: boolean;
  blendMode: "normal" | "multiply" | "screen" | "add";
  multiplyColor: Color4;
  screenColor: Color4;
  clipTo?: { targetIds: string[]; inverted?: boolean };
  /** Canvas-space deformed vertices [x0, y0, x1, y1, ...] */
  vertices: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
  pivotCanvas: Vec2;
  /** Bounds in canvas coordinates for quick picking */
  bounds: { x: number; y: number; width: number; height: number };
}

export interface DebugWarpOverlay {
  nodeId: string;
  name: string;
  cols: number;
  rows: number;
  controlPoints: Vec2[];
  isVirtual: boolean;
}

export interface EvaluatedFrame {
  width: number;
  height: number;
  params: Record<string, number>;
  meshes: EvaluatedMesh[];
  debugWarps: DebugWarpOverlay[];
}

export interface DemoProjectBundle {
  project: OpenRigProject;
  /** Relative file paths (e.g. "assets/layers/head.png") mapped to PNG Buffers */
  files: Record<string, Buffer>;
}
