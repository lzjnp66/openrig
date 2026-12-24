import {
  Color4,
  DEFAULT_MULTIPLY_COLOR,
  DEFAULT_SCREEN_COLOR,
  KeyformBinding,
  MeshNode,
  OpenRigProject,
  ParameterDef,
  PhysicsRigDef,
  SceneNode,
  Vec2,
  WarpDeformerNode,
} from "@openrig/spec";
import {
  DebugWarpOverlay,
  EvaluatedFrame,
  EvaluatedMesh,
  ModifierCompiler,
} from "./types.js";
import {
  applyDeformerChain,
  EvaluatedMeshTransform,
  EvaluatedTransformStep,
  invertDeformerChain,
} from "./deformer.js";
import { EvaluatedPropertyMap, evaluateKeyforms } from "./interpolator.js";
import { defaultMeshGenerator, MeshData } from "./mesh.js";
import { PhysicsEngine } from "./physics.js";

function isVec2(v: unknown): v is Vec2 {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    typeof v[0] === "number" &&
    typeof v[1] === "number"
  );
}

function isColor4(v: unknown): v is Color4 {
  return (
    Array.isArray(v) &&
    v.length === 4 &&
    typeof v[0] === "number" &&
    typeof v[1] === "number" &&
    typeof v[2] === "number" &&
    typeof v[3] === "number"
  );
}

function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

function buildEvalStepMap(
  nodes: SceneNode[],
  assets: OpenRigProject["assets"],
  evaluatedProps: EvaluatedPropertyMap,
): Map<string, EvaluatedTransformStep> {
  const evalStepMap = new Map<string, EvaluatedTransformStep>();
  for (const node of nodes) {
    const props = evaluatedProps.get(node.id);
    if (node.type === "rotation_deformer") {
      const dPos: Vec2 = isVec2(props?.position) ? props.position : [0, 0];
      const dRot = typeof props?.rotation === "number" ? props.rotation : 0;
      const dScale: Vec2 = isVec2(props?.scale) ? props.scale : [1, 1];
      evalStepMap.set(node.id, {
        type: "rotation_deformer",
        node,
        position: [node.position[0], node.position[1]],
        translation: dPos,
        rotation: node.rotation + dRot,
        scale: [node.scale[0] * dScale[0], node.scale[1] * dScale[1]],
      });
    } else if (node.type === "warp_deformer") {
      const deltas = Array.isArray(props?.warp_deltas)
        ? (props.warp_deltas as Vec2[])
        : null;
      const pts: Vec2[] = node.controlPoints.map((pt, i) => {
        const d = deltas?.[i];
        return d ? [pt[0] + d[0], pt[1] + d[1]] : [pt[0], pt[1]];
      });
      evalStepMap.set(node.id, {
        type: "warp_deformer",
        node,
        controlPoints: pts,
      });
    } else {
      const asset = assets[node.assetId];
      const assetW = asset ? asset.width : 0;
      const assetH = asset ? asset.height : 0;
      const dPos: Vec2 = isVec2(props?.position) ? props.position : [0, 0];
      const dRot = typeof props?.rotation === "number" ? props.rotation : 0;
      const dScale: Vec2 = isVec2(props?.scale) ? props.scale : [1, 1];
      const dOp = typeof props?.opacity === "number" ? props.opacity : 1;
      const dDrawOrder =
        typeof props?.drawOrder === "number" && Number.isFinite(props.drawOrder)
          ? props.drawOrder
          : 0;
      const vertexDeltas = Array.isArray(props?.vertex_deltas)
        ? (props.vertex_deltas as Vec2[])
        : null;
      const baseMul = node.multiplyColor ?? DEFAULT_MULTIPLY_COLOR;
      const kfMul = isColor4(props?.multiplyColor) ? props.multiplyColor : DEFAULT_MULTIPLY_COLOR;
      const multiplyColor: Color4 = [
        clamp01(baseMul[0] * kfMul[0]),
        clamp01(baseMul[1] * kfMul[1]),
        clamp01(baseMul[2] * kfMul[2]),
        clamp01(baseMul[3] * kfMul[3]),
      ];
      const baseScr = node.screenColor ?? DEFAULT_SCREEN_COLOR;
      const kfScr = isColor4(props?.screenColor) ? props.screenColor : DEFAULT_SCREEN_COLOR;
      const screenColor: Color4 = [
        clamp01(baseScr[0] + kfScr[0] - baseScr[0] * kfScr[0]),
        clamp01(baseScr[1] + kfScr[1] - baseScr[1] * kfScr[1]),
        clamp01(baseScr[2] + kfScr[2] - baseScr[2] * kfScr[2]),
        clamp01(baseScr[3] + kfScr[3] - baseScr[3] * kfScr[3]),
      ];
      evalStepMap.set(node.id, {
        type: "mesh",
        node,
        pivot: [
          node.position[0] + node.pivot[0] * assetW,
          node.position[1] + node.pivot[1] * assetH,
        ],
        translation: dPos,
        rotation: node.rotation + dRot,
        scale: [node.scale[0] * dScale[0], node.scale[1] * dScale[1]],
        opacity: node.opacity * dOp,
        drawOrder: node.drawOrder + dDrawOrder,
        vertexDeltas,
        multiplyColor,
        screenColor,
      });
    }
  }
  return evalStepMap;
}

function collectAncestorChain(
  nodeId: string,
  nodeMap: Map<string, SceneNode>,
  evalStepMap: Map<string, EvaluatedTransformStep>,
): EvaluatedTransformStep[] {
  const chain: EvaluatedTransformStep[] = [];
  const seen = new Set<string>([nodeId]);
  let cur = nodeMap.get(nodeId)?.parentId ?? null;
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    const parentNode = nodeMap.get(cur);
    if (!parentNode) break;
    const step = evalStepMap.get(cur);
    if (step) chain.push(step);
    cur = parentNode.parentId;
  }
  return chain;
}

function computeBounds(vertices: Float32Array): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  if (vertices.length < 2) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < vertices.length; i += 2) {
    const wx = vertices[i];
    const wy = vertices[i + 1];
    if (wx < minX) minX = wx;
    if (wy < minY) minY = wy;
    if (wx > maxX) maxX = wx;
    if (wy > maxY) maxY = wy;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Transforms a canvas-space point into the local rest space of `warpId`
 * by inverting the evaluated ancestor chain above `warpId` (root down to `warpId.parentId`).
 */
export function canvasToWarpLocal(
  canvasPt: Vec2,
  warpId: string,
  project: OpenRigProject,
  paramValues: Record<string, number> = {},
): Vec2 {
  const fullParams: Record<string, number> = {};
  for (const p of project.parameters) fullParams[p.id] = p.default;
  for (const [k, v] of Object.entries(paramValues)) fullParams[k] = v;

  const evaluatedProps = evaluateKeyforms(project.keyforms, fullParams);
  const nodeMap = new Map<string, SceneNode>();
  for (const n of project.nodes) nodeMap.set(n.id, n);

  if (!nodeMap.has(warpId)) {
    return [canvasPt[0], canvasPt[1]];
  }

  const evalStepMap = buildEvalStepMap(project.nodes, project.assets, evaluatedProps);
  const chain = collectAncestorChain(warpId, nodeMap, evalStepMap);
  if (chain.length === 0) return [canvasPt[0], canvasPt[1]];
  return invertDeformerChain(canvasPt, chain);
}

/**
 * Transforms a canvas-space point into the local rest space of `meshId`
 * (relative to `node.position`, matching `meshData.vertices` + `vertex_deltas`)
 * by inverting the mesh's own evaluated transform and its ancestor deformer chain.
 */
export function canvasToMeshLocal(
  canvasPt: Vec2,
  meshId: string,
  project: OpenRigProject,
  paramValues: Record<string, number> = {},
): Vec2 {
  const fullParams: Record<string, number> = {};
  for (const p of project.parameters) fullParams[p.id] = p.default;
  for (const [k, v] of Object.entries(paramValues)) fullParams[k] = v;

  const evaluatedProps = evaluateKeyforms(project.keyforms, fullParams);
  const nodeMap = new Map<string, SceneNode>();
  for (const n of project.nodes) nodeMap.set(n.id, n);

  const node = nodeMap.get(meshId);
  if (!node || node.type !== "mesh") {
    return [canvasPt[0], canvasPt[1]];
  }

  const evalStepMap = buildEvalStepMap(project.nodes, project.assets, evaluatedProps);
  const ownStep = evalStepMap.get(meshId);
  const ancestors = collectAncestorChain(meshId, nodeMap, evalStepMap);
  const fullChain = ownStep ? [ownStep, ...ancestors] : ancestors;
  const preTransform =
    fullChain.length > 0 ? invertDeformerChain(canvasPt, fullChain) : ([canvasPt[0], canvasPt[1]] as Vec2);
  return [preTransform[0] - node.position[0], preTransform[1] - node.position[1]];
}

/**
 * Automatically discovers matching seam vertex pairs between two evaluated meshes
 * within `maxDistancePx`.
 */
export function createAutoGluePairs(
  frame: EvaluatedFrame,
  meshAId: string,
  meshBId: string,
  maxDistancePx = 8,
): Array<{ indexA: number; indexB: number; weight: number }> {
  if (meshAId === meshBId || maxDistancePx < 0) return [];
  const meshA = frame.meshes.find((m) => m.nodeId === meshAId);
  const meshB = frame.meshes.find((m) => m.nodeId === meshBId);
  if (!meshA || !meshB) return [];

  const countA = Math.floor(meshA.vertices.length / 2);
  const countB = Math.floor(meshB.vertices.length / 2);
  if (countA === 0 || countB === 0) return [];

  const maxDistSq = maxDistancePx * maxDistancePx;
  const pairs: Array<{ indexA: number; indexB: number; weight: number }> = [];

  for (let i = 0; i < countA; i++) {
    const ax = meshA.vertices[i * 2];
    const ay = meshA.vertices[i * 2 + 1];
    let bestJ = -1;
    let bestDistSq = maxDistSq;

    for (let j = 0; j < countB; j++) {
      const dx = ax - meshB.vertices[j * 2];
      const dy = ay - meshB.vertices[j * 2 + 1];
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestDistSq) {
        bestDistSq = d2;
        bestJ = j;
      }
    }

    if (bestJ >= 0) {
      const dist = Math.sqrt(bestDistSq);
      const weight =
        maxDistancePx <= 1e-6
          ? 1
          : Math.max(0.2, Math.min(1, 1 - 0.8 * (dist / maxDistancePx)));
      pairs.push({ indexA: i, indexB: bestJ, weight });
    }
  }

  return pairs;
}

export class RigRuntime {
  private project: OpenRigProject;
  private compilers: Map<string, ModifierCompiler>;
  private physics = new PhysicsEngine();
  private meshCache = new Map<string, MeshData>();

  private compiledParams: ParameterDef[] = [];
  private compiledNodes: SceneNode[] = [];
  private compiledKeyforms: KeyformBinding[] = [];
  private compiledPhysics: PhysicsRigDef[] = [];
  private virtualNodeIds = new Set<string>();
  private reparentMap = new Map<string, string | null>();
  private elapsed = 0;

  constructor(project: OpenRigProject, compilers: ModifierCompiler[] = []) {
    this.project = project;
    this.compilers = new Map(compilers.map((c) => [c.type, c]));
    this.rebuild();
  }

  setProject(project: OpenRigProject): void {
    this.project = project;
    this.meshCache.clear();
    this.rebuild();
  }

  getProject(): OpenRigProject {
    return this.project;
  }

  resetPhysics(): void {
    this.physics.reset();
    this.elapsed = 0;
  }

  getAllParameters(): ParameterDef[] {
    return this.compiledParams;
  }

  canvasToWarpLocal(
    canvasPt: Vec2,
    warpId: string,
    paramValues: Record<string, number> = {},
  ): Vec2 {
    const fullParams: Record<string, number> = {};
    for (const p of this.compiledParams) fullParams[p.id] = p.default;
    for (const [k, v] of Object.entries(paramValues)) fullParams[k] = v;

    const evaluatedProps = evaluateKeyforms(this.compiledKeyforms, fullParams);
    const nodeMap = new Map<string, SceneNode>();
    for (const n of this.compiledNodes) nodeMap.set(n.id, n);

    if (!nodeMap.has(warpId)) {
      return [canvasPt[0], canvasPt[1]];
    }

    const evalStepMap = buildEvalStepMap(this.compiledNodes, this.project.assets, evaluatedProps);
    const chain = collectAncestorChain(warpId, nodeMap, evalStepMap);
    if (chain.length === 0) return [canvasPt[0], canvasPt[1]];
    return invertDeformerChain(canvasPt, chain);
  }

  canvasToMeshLocal(
    canvasPt: Vec2,
    meshId: string,
    paramValues: Record<string, number> = {},
  ): Vec2 {
    const fullParams: Record<string, number> = {};
    for (const p of this.compiledParams) fullParams[p.id] = p.default;
    for (const [k, v] of Object.entries(paramValues)) fullParams[k] = v;

    const evaluatedProps = evaluateKeyforms(this.compiledKeyforms, fullParams);
    const nodeMap = new Map<string, SceneNode>();
    for (const n of this.compiledNodes) nodeMap.set(n.id, n);

    const node = nodeMap.get(meshId);
    if (!node || node.type !== "mesh") {
      return [canvasPt[0], canvasPt[1]];
    }

    const evalStepMap = buildEvalStepMap(this.compiledNodes, this.project.assets, evaluatedProps);
    const ownStep = evalStepMap.get(meshId);
    const ancestors = collectAncestorChain(meshId, nodeMap, evalStepMap);
    const fullChain = ownStep ? [ownStep, ...ancestors] : ancestors;
    const preTransform =
      fullChain.length > 0 ? invertDeformerChain(canvasPt, fullChain) : ([canvasPt[0], canvasPt[1]] as Vec2);
    return [preTransform[0] - node.position[0], preTransform[1] - node.position[1]];
  }

  private rebuild(): void {
    const paramMap = new Map<string, ParameterDef>();
    for (const p of this.project.parameters) paramMap.set(p.id, p);

    const nodeList: SceneNode[] = this.project.nodes.map((n) => structuredClone(n));
    const keyformList: KeyformBinding[] = this.project.keyforms.map((k) => structuredClone(k));
    const physicsList: PhysicsRigDef[] = this.project.physics.map((p) => structuredClone(p));

    this.virtualNodeIds.clear();
    this.reparentMap.clear();

    for (const mod of this.project.modifiers) {
      if (!mod.enabled) continue;
      const compiler = this.compilers.get(mod.type);
      if (!compiler) continue;
      const contrib = compiler.compile(
        { ...this.project, nodes: nodeList },
        mod,
      );
      for (const p of contrib.parameters) {
        if (!paramMap.has(p.id)) paramMap.set(p.id, p);
      }
      for (const n of contrib.nodes) {
        this.virtualNodeIds.add(n.id);
        nodeList.push(n);
      }
      for (const kf of contrib.keyforms) keyformList.push(kf);
      for (const ph of contrib.physics) physicsList.push(ph);
      if (contrib.reparent) {
        for (const [childId, newParent] of Object.entries(contrib.reparent)) {
          this.reparentMap.set(childId, newParent);
        }
      }
    }

    // Apply virtual reparenting (e.g. hair_sway wrapping a mesh in a virtual WarpDeformer)
    for (const n of nodeList) {
      if (this.reparentMap.has(n.id)) {
        n.parentId = this.reparentMap.get(n.id) ?? null;
      }
    }

    this.compiledParams = Array.from(paramMap.values());
    this.compiledNodes = nodeList;
    this.compiledKeyforms = keyformList;
    this.compiledPhysics = physicsList;
  }

  private getOrBuildMesh(node: MeshNode): MeshData | null {
    const asset = this.project.assets[node.assetId];
    if (!asset) return null;
    const key = `${node.id}:${JSON.stringify(node.meshSpec)}:${asset.width}x${asset.height}`;
    const hit = this.meshCache.get(key);
    if (hit) return hit;
    const built = defaultMeshGenerator.generate(node, asset);
    this.meshCache.set(key, built);
    return built;
  }

  step(
    dt: number,
    overrides?: Record<string, number>,
    autoAnimate = false,
  ): EvaluatedFrame {
    const safeDt = Math.max(0, dt);
    this.elapsed += safeDt;

    const params: Record<string, number> = {};
    for (const p of this.compiledParams) params[p.id] = p.default;

    if (autoAnimate) {
      if (!overrides || !("ParamBreath" in overrides)) {
        const breathMod = this.project.modifiers.find((m) => m.type === "breath" && m.enabled);
        const period = breathMod && breathMod.type === "breath" ? breathMod.periodSec : 3.6;
        params.ParamBreath = 0.5 + 0.5 * Math.sin((this.elapsed / period) * Math.PI * 2 - Math.PI / 2);
      }

      if (!overrides || (!("ParamEyeLOpen" in overrides) && !("ParamEyeROpen" in overrides))) {
        const blinkMod = this.project.modifiers.find((m) => m.type === "blink" && m.enabled);
        const interval = blinkMod && blinkMod.type === "blink" ? blinkMod.autoIntervalSec : 3.8;
        const dur = blinkMod && blinkMod.type === "blink" ? blinkMod.blinkDurationSec : 0.18;
        const phase = this.elapsed % interval;
        let open = 1;
        if (phase > interval - dur) {
          const u = (phase - (interval - dur)) / dur;
          open = Math.abs(Math.cos(u * Math.PI));
        }
        params.ParamEyeLOpen = open;
        params.ParamEyeROpen = open;
      }
    }

    if (overrides) {
      for (const [k, v] of Object.entries(overrides)) {
        params[k] = v;
      }
    }

    // Integrate physics rigs
    const physOut = this.physics.step(safeDt, this.compiledPhysics, params);
    for (const [k, v] of Object.entries(physOut)) {
      if (!overrides || !(k in overrides)) {
        params[k] = v;
      }
    }

    // Evaluate all keyforms
    const evaluatedProps = evaluateKeyforms(this.compiledKeyforms, params);

    const nodeMap = new Map<string, SceneNode>();
    for (const n of this.compiledNodes) nodeMap.set(n.id, n);

    const evalStepMap = buildEvalStepMap(this.compiledNodes, this.project.assets, evaluatedProps);
    const debugWarps: DebugWarpOverlay[] = [];

    for (const node of this.compiledNodes) {
      if (node.type !== "warp_deformer") continue;
      const d = evalStepMap.get(node.id);
      if (!d || d.type !== "warp_deformer") continue;
      const chain = collectAncestorChain(node.id, nodeMap, evalStepMap);
      const worldPts = d.controlPoints.map((pt) => applyDeformerChain(pt, chain));
      debugWarps.push({
        nodeId: node.id,
        name: node.name,
        cols: node.cols,
        rows: node.rows,
        controlPoints: worldPts,
        isVirtual: this.virtualNodeIds.has(node.id),
      });
    }

    const meshes: EvaluatedMesh[] = [];
    for (const node of this.compiledNodes) {
      if (node.type !== "mesh") continue;
      const meshData = this.getOrBuildMesh(node);
      if (!meshData) continue;

      const ownStep = evalStepMap.get(node.id) as EvaluatedMeshTransform;
      const chain = collectAncestorChain(node.id, nodeMap, evalStepMap);

      let opacityMul = 1;
      for (const step of chain) {
        if (step.type === "mesh") {
          opacityMul *= step.opacity;
        }
      }

      const pivotLocalX = node.pivot[0] * meshData.width;
      const pivotLocalY = node.pivot[1] * meshData.height;

      const ownSx = ownStep.scale[0];
      const ownSy = ownStep.scale[1];
      const ownRot = (ownStep.rotation * Math.PI) / 180;
      const ownCos = Math.cos(ownRot);
      const ownSin = Math.sin(ownRot);

      const baseX = ownStep.pivot[0] + ownStep.translation[0];
      const baseY = ownStep.pivot[1] + ownStep.translation[1];

      const vertexDeltas = ownStep.vertexDeltas ?? null;
      const vxOut = new Float32Array(meshData.vertices.length);
      for (let i = 0, vi = 0; i < meshData.vertices.length; i += 2, vi++) {
        const d = vertexDeltas?.[vi];
        const rx = meshData.vertices[i] + (d ? d[0] : 0);
        const ry = meshData.vertices[i + 1] + (d ? d[1] : 0);
        const lx = (rx - pivotLocalX) * ownSx;
        const ly = (ry - pivotLocalY) * ownSy;
        let wx = baseX + lx * ownCos - ly * ownSin;
        let wy = baseY + lx * ownSin + ly * ownCos;

        if (chain.length > 0) {
          const transformed = applyDeformerChain([wx, wy], chain);
          wx = transformed[0];
          wy = transformed[1];
        }

        vxOut[i] = wx;
        vxOut[i + 1] = wy;
      }

      const pivotCanvas =
        chain.length > 0 ? applyDeformerChain([baseX, baseY], chain) : ([baseX, baseY] as Vec2);

      meshes.push({
        nodeId: node.id,
        name: node.name,
        assetId: node.assetId,
        drawOrder: ownStep.drawOrder ?? node.drawOrder,
        opacity: Math.max(0, Math.min(1, ownStep.opacity * opacityMul)),
        visible: node.visible,
        blendMode: node.blendMode,
        multiplyColor: ownStep.multiplyColor ?? [...DEFAULT_MULTIPLY_COLOR] as Color4,
        screenColor: ownStep.screenColor ?? [...DEFAULT_SCREEN_COLOR] as Color4,
        clipTo: node.clipTo,
        vertices: vxOut,
        uvs: meshData.uvs,
        indices: meshData.indices,
        pivotCanvas,
        bounds: computeBounds(vxOut),
      });
    }

    // Glue Seam Constraint Pass
    const glueList = this.project.glue ?? [];
    if (glueList.length > 0) {
      const meshMap = new Map<string, EvaluatedMesh>();
      for (const m of meshes) meshMap.set(m.nodeId, m);
      const modifiedMeshes = new Set<EvaluatedMesh>();

      for (const glue of glueList) {
        if (!glue.enabled || glue.meshAId === glue.meshBId) continue;
        const meshA = meshMap.get(glue.meshAId);
        const meshB = meshMap.get(glue.meshBId);
        if (!meshA || !meshB) continue;

        const countA = meshA.vertices.length / 2;
        const countB = meshB.vertices.length / 2;
        for (const pair of glue.pairs) {
          if (
            !Number.isInteger(pair.indexA) ||
            !Number.isInteger(pair.indexB) ||
            pair.indexA < 0 ||
            pair.indexB < 0 ||
            pair.indexA >= countA ||
            pair.indexB >= countB
          ) {
            continue;
          }
          const w = Math.max(0, Math.min(1, glue.strength * (pair.weight ?? 1)));
          if (w <= 0) continue;

          const ia = pair.indexA * 2;
          const ib = pair.indexB * 2;
          const vAx = meshA.vertices[ia];
          const vAy = meshA.vertices[ia + 1];
          const vBx = meshB.vertices[ib];
          const vBy = meshB.vertices[ib + 1];

          const targetX = vAx * (1 - glue.bias) + vBx * glue.bias;
          const targetY = vAy * (1 - glue.bias) + vBy * glue.bias;

          meshA.vertices[ia] = vAx + (targetX - vAx) * w;
          meshA.vertices[ia + 1] = vAy + (targetY - vAy) * w;
          meshB.vertices[ib] = vBx + (targetX - vBx) * w;
          meshB.vertices[ib + 1] = vBy + (targetY - vBy) * w;

          modifiedMeshes.add(meshA);
          modifiedMeshes.add(meshB);
        }
      }

      for (const m of modifiedMeshes) {
        m.bounds = computeBounds(m.vertices);
      }
    }

    meshes.sort((a, b) => a.drawOrder - b.drawOrder);

    return {
      width: this.project.meta.canvas.width,
      height: this.project.meta.canvas.height,
      params,
      meshes,
      debugWarps,
    };
  }
}

export function createIdentityWarpPoints(
  bounds: { x: number; y: number; width: number; height: number },
  cols: number,
  rows: number,
): Vec2[] {
  const pts: Vec2[] = [];
  for (let r = 0; r < rows; r++) {
    const v = rows === 1 ? 0 : r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = cols === 1 ? 0 : c / (cols - 1);
      pts.push([bounds.x + u * bounds.width, bounds.y + v * bounds.height]);
    }
  }
  return pts;
}

export type { WarpDeformerNode };
