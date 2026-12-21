import {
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
import { applyDeformerChain, EvaluatedDeformer } from "./deformer.js";
import { evaluateKeyforms } from "./interpolator.js";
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

    const evalDeformerMap = new Map<string, EvaluatedDeformer>();
    const debugWarps: DebugWarpOverlay[] = [];

    // Pre-evaluate deformer states
    for (const node of this.compiledNodes) {
      if (node.type === "rotation_deformer") {
        const props = evaluatedProps.get(node.id);
        const dPos = isVec2(props?.position) ? props.position : [0, 0];
        const dRot = typeof props?.rotation === "number" ? props.rotation : 0;
        const dScale = isVec2(props?.scale) ? props.scale : [1, 1];
        evalDeformerMap.set(node.id, {
          type: "rotation_deformer",
          node,
          position: [node.position[0] + dPos[0], node.position[1] + dPos[1]],
          rotation: node.rotation + dRot,
          scale: [node.scale[0] * dScale[0], node.scale[1] * dScale[1]],
        });
      } else if (node.type === "warp_deformer") {
        const props = evaluatedProps.get(node.id);
        const deltas = Array.isArray(props?.warp_deltas)
          ? (props.warp_deltas as Vec2[])
          : null;
        const pts: Vec2[] = node.controlPoints.map((pt, i) => {
          const d = deltas?.[i];
          return d ? [pt[0] + d[0], pt[1] + d[1]] : [pt[0], pt[1]];
        });
        evalDeformerMap.set(node.id, {
          type: "warp_deformer",
          node,
          controlPoints: pts,
        });
      }
    }

    // Collect transformed warp overlays (respecting parent deformers!)
    const getChain = (nodeId: string): EvaluatedDeformer[] => {
      const chain: EvaluatedDeformer[] = [];
      const seen = new Set<string>([nodeId]);
      let cur = nodeMap.get(nodeId)?.parentId ?? null;
      while (cur !== null && !seen.has(cur)) {
        seen.add(cur);
        const parentNode = nodeMap.get(cur);
        if (!parentNode) break;
        const d = evalDeformerMap.get(cur);
        if (d) chain.push(d);
        cur = parentNode.parentId;
      }
      return chain;
    };

    const getMeshTransformChain = (node: SceneNode): {
      posOffset: Vec2;
      rotOffset: number;
      scaleMul: Vec2;
      opacityMul: number;
      deformers: EvaluatedDeformer[];
    } => {
      let posX = 0;
      let posY = 0;
      let rot = 0;
      let sx = 1;
      let sy = 1;
      let op = 1;
      const deformers: EvaluatedDeformer[] = [];

      const seen = new Set<string>([node.id]);
      let cur = node.parentId;
      while (cur !== null && !seen.has(cur)) {
        seen.add(cur);
        const parentNode = nodeMap.get(cur);
        if (!parentNode) break;
        const pProps = evaluatedProps.get(cur);
        if (parentNode.type === "mesh") {
          const dp = isVec2(pProps?.position) ? pProps.position : [0, 0];
          const dr = typeof pProps?.rotation === "number" ? pProps.rotation : 0;
          const ds = isVec2(pProps?.scale) ? pProps.scale : [1, 1];
          const dop = typeof pProps?.opacity === "number" ? pProps.opacity : 1;
          posX += dp[0];
          posY += dp[1];
          rot += dr + parentNode.rotation;
          sx *= ds[0] * parentNode.scale[0];
          sy *= ds[1] * parentNode.scale[1];
          op *= dop * parentNode.opacity;
        } else {
          const d = evalDeformerMap.get(cur);
          if (d) deformers.push(d);
        }
        cur = parentNode.parentId;
      }

      return { posOffset: [posX, posY], rotOffset: rot, scaleMul: [sx, sy], opacityMul: op, deformers };
    };

    for (const node of this.compiledNodes) {
      if (node.type !== "warp_deformer") continue;
      const d = evalDeformerMap.get(node.id);
      if (!d || d.type !== "warp_deformer") continue;
      const chain = getChain(node.id);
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

      const props = evaluatedProps.get(node.id);
      const dPos = isVec2(props?.position) ? props.position : [0, 0];
      const dRot = typeof props?.rotation === "number" ? props.rotation : 0;
      const dScale = isVec2(props?.scale) ? props.scale : [1, 1];
      const dOp = typeof props?.opacity === "number" ? props.opacity : 1;

      const chain = getMeshTransformChain(node);
      const localW = meshData.width;
      const localH = meshData.height;
      const pivotLocalX = node.pivot[0] * localW;
      const pivotLocalY = node.pivot[1] * localH;

      const ownSx = node.scale[0] * dScale[0];
      const ownSy = node.scale[1] * dScale[1];
      const ownRot = ((node.rotation + dRot) * Math.PI) / 180;
      const ownCos = Math.cos(ownRot);
      const ownSin = Math.sin(ownRot);

      const baseX = node.position[0] + dPos[0] + pivotLocalX;
      const baseY = node.position[1] + dPos[1] + pivotLocalY;

      // Walk upward past non-mesh deformers to find nearest ancestor mesh pivot (e.g. head)
      let ancestorMesh: MeshNode | undefined;
      let cursor = node.parentId;
      const seenAnc = new Set<string>([node.id]);
      while (cursor !== null && !seenAnc.has(cursor)) {
        seenAnc.add(cursor);
        const pNode = nodeMap.get(cursor);
        if (!pNode) break;
        if (pNode.type === "mesh") {
          ancestorMesh = pNode;
          break;
        }
        cursor = pNode.parentId;
      }

      let parentPivotCanvas: Vec2 | null = null;
      let parentRad = 0;
      if (ancestorMesh) {
        const assetP = this.project.assets[ancestorMesh.assetId];
        const ppProps = evaluatedProps.get(ancestorMesh.id);
        const ppPos = isVec2(ppProps?.position) ? ppProps.position : [0, 0];
        if (assetP) {
          parentPivotCanvas = [
            ancestorMesh.position[0] + ppPos[0] + ancestorMesh.pivot[0] * assetP.width,
            ancestorMesh.position[1] + ppPos[1] + ancestorMesh.pivot[1] * assetP.height,
          ];
          parentRad = (chain.rotOffset * Math.PI) / 180;
        }
      }
      const pCos = Math.cos(parentRad);
      const pSin = Math.sin(parentRad);

      const vxOut = new Float32Array(meshData.vertices.length);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (let i = 0; i < meshData.vertices.length; i += 2) {
        const lx = (meshData.vertices[i] - pivotLocalX) * ownSx;
        const ly = (meshData.vertices[i + 1] - pivotLocalY) * ownSy;
        let wx = baseX + lx * ownCos - ly * ownSin;
        let wy = baseY + lx * ownSin + ly * ownCos;

        // First apply warp/rotation deformers in ancestor chain
        if (chain.deformers.length > 0) {
          const transformed = applyDeformerChain([wx, wy], chain.deformers);
          wx = transformed[0];
          wy = transformed[1];
        }

        // Apply parent mesh inherited translation & rotation
        if (parentPivotCanvas && parentRad !== 0) {
          const rx = wx - parentPivotCanvas[0];
          const ry = wy - parentPivotCanvas[1];
          wx = parentPivotCanvas[0] + rx * pCos - ry * pSin;
          wy = parentPivotCanvas[1] + rx * pSin + ry * pCos;
        }
        wx += chain.posOffset[0];
        wy += chain.posOffset[1];

        vxOut[i] = wx;
        vxOut[i + 1] = wy;
        if (wx < minX) minX = wx;
        if (wy < minY) minY = wy;
        if (wx > maxX) maxX = wx;
        if (wy > maxY) maxY = wy;
      }

      const pivotWorld = applyDeformerChain([baseX, baseY], chain.deformers);
      meshes.push({
        nodeId: node.id,
        name: node.name,
        assetId: node.assetId,
        drawOrder: node.drawOrder,
        opacity: Math.max(0, Math.min(1, node.opacity * dOp * chain.opacityMul)),
        visible: node.visible,
        blendMode: node.blendMode,
        clipTo: node.clipTo,
        vertices: vxOut,
        uvs: meshData.uvs,
        indices: meshData.indices,
        pivotCanvas: [pivotWorld[0] + chain.posOffset[0], pivotWorld[1] + chain.posOffset[1]],
        bounds: {
          x: minX,
          y: minY,
          width: Math.max(1, maxX - minX),
          height: Math.max(1, maxY - minY),
        },
      });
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
