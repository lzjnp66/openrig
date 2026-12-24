import { Color4, MeshNode, RotationDeformerNode, Vec2, WarpDeformerNode } from "@openrig/spec";

export interface EvaluatedRotationDeformer {
  type: "rotation_deformer";
  node: RotationDeformerNode;
  position: Vec2;
  translation?: Vec2;
  rotation: number;
  scale: Vec2;
}

export interface EvaluatedWarpDeformer {
  type: "warp_deformer";
  node: WarpDeformerNode;
  controlPoints: Vec2[];
}

export interface EvaluatedMeshTransform {
  type: "mesh";
  node: MeshNode;
  pivot: Vec2;
  translation: Vec2;
  rotation: number;
  scale: Vec2;
  opacity: number;
  drawOrder?: number;
  vertexDeltas?: Vec2[] | null;
  multiplyColor?: Color4;
  screenColor?: Color4;
}

export type EvaluatedDeformer = EvaluatedRotationDeformer | EvaluatedWarpDeformer;
export type EvaluatedTransformStep = EvaluatedDeformer | EvaluatedMeshTransform;

function catmullRom1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  const val =
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  // Clamp to segment interval to prevent overshoot/back-folding in warp cages
  const lo = Math.min(p1, p2);
  const hi = Math.max(p1, p2);
  return Math.max(lo, Math.min(hi, val));
}

function sampleGrid(
  cols: number,
  rows: number,
  pts: Vec2[],
  c: number,
  r: number,
): Vec2 {
  const cc = Math.max(0, Math.min(cols - 1, c));
  const rr = Math.max(0, Math.min(rows - 1, r));
  return pts[rr * cols + cc];
}

/**
 * Evaluates normalized (u, v) coordinate inside a WarpDeformer grid.
 * Points slightly outside [0, 1] extrapolate smoothly via the boundary cell.
 */
export function evaluateWarpPoint(
  u: number,
  v: number,
  cols: number,
  rows: number,
  controlPoints: Vec2[],
  interpolation: "bilinear" | "bicubic",
): Vec2 {
  const maxC = cols - 1;
  const maxR = rows - 1;
  const gx = u * maxC;
  const gy = v * maxR;

  const ci = Math.max(0, Math.min(maxC - 1, Math.floor(gx)));
  const ri = Math.max(0, Math.min(maxR - 1, Math.floor(gy)));
  const tx = gx - ci;
  const ty = gy - ri;

  if (interpolation === "bilinear" || cols < 4 || rows < 4) {
    const p00 = sampleGrid(cols, rows, controlPoints, ci, ri);
    const p10 = sampleGrid(cols, rows, controlPoints, ci + 1, ri);
    const p01 = sampleGrid(cols, rows, controlPoints, ci, ri + 1);
    const p11 = sampleGrid(cols, rows, controlPoints, ci + 1, ri + 1);

    const topX = p00[0] + (p10[0] - p00[0]) * tx;
    const topY = p00[1] + (p10[1] - p00[1]) * tx;
    const botX = p01[0] + (p11[0] - p01[0]) * tx;
    const botY = p01[1] + (p11[1] - p01[1]) * tx;

    return [topX + (botX - topX) * ty, topY + (botY - topY) * ty];
  }

  // Bicubic Catmull-Rom tensor product over clamped 4x4 neighborhood.
  const cx = Math.max(0, Math.min(1, tx));
  const cy = Math.max(0, Math.min(1, ty));

  const rowX = [0, 0, 0, 0];
  const rowY = [0, 0, 0, 0];
  for (let m = -1; m <= 2; m++) {
    const p0 = sampleGrid(cols, rows, controlPoints, ci - 1, ri + m);
    const p1 = sampleGrid(cols, rows, controlPoints, ci, ri + m);
    const p2 = sampleGrid(cols, rows, controlPoints, ci + 1, ri + m);
    const p3 = sampleGrid(cols, rows, controlPoints, ci + 2, ri + m);
    rowX[m + 1] = catmullRom1D(p0[0], p1[0], p2[0], p3[0], cx);
    rowY[m + 1] = catmullRom1D(p0[1], p1[1], p2[1], p3[1], cx);
  }

  let outX = catmullRom1D(rowX[0], rowX[1], rowX[2], rowX[3], cy);
  let outY = catmullRom1D(rowY[0], rowY[1], rowY[2], rowY[3], cy);

  // Add linear boundary extrapolation when outside [0, 1]
  if (tx !== cx || ty !== cy) {
    const clamped = evaluateWarpPoint(
      Math.max(0, Math.min(1, u)),
      Math.max(0, Math.min(1, v)),
      cols,
      rows,
      controlPoints,
      "bilinear",
    );
    const raw = evaluateWarpPoint(u, v, cols, rows, controlPoints, "bilinear");
    outX += raw[0] - clamped[0];
    outY += raw[1] - clamped[1];
  }

  return [outX, outY];
}

function applyPivotAffine(
  pt: Vec2,
  pivot: Vec2,
  scale: Vec2,
  rotationDeg: number,
  translation: Vec2,
): Vec2 {
  const [px, py] = pivot;
  const [sx, sy] = scale;
  const [tx, ty] = translation;
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = (pt[0] - px) * sx;
  const dy = (pt[1] - py) * sy;
  return [px + dx * cos - dy * sin + tx, py + dx * sin + dy * cos + ty];
}

function invertPivotAffine(
  pt: Vec2,
  pivot: Vec2,
  scale: Vec2,
  rotationDeg: number,
  translation: Vec2,
): Vec2 {
  const [px, py] = pivot;
  const [sx, sy] = scale;
  const [tx, ty] = translation;
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = pt[0] - tx - px;
  const ry = pt[1] - ty - py;
  const dx = rx * cos + ry * sin;
  const dy = -rx * sin + ry * cos;
  return [
    px + (Math.abs(sx) > 1e-8 ? dx / sx : dx),
    py + (Math.abs(sy) > 1e-8 ? dy / sy : dy),
  ];
}

export function applySingleDeformer(
  pt: Vec2,
  deformer: EvaluatedTransformStep,
): Vec2 {
  if (deformer.type === "rotation_deformer") {
    return applyPivotAffine(
      pt,
      deformer.position,
      deformer.scale,
      deformer.rotation,
      deformer.translation ?? [0, 0],
    );
  }

  if (deformer.type === "mesh") {
    return applyPivotAffine(
      pt,
      deformer.pivot,
      deformer.scale,
      deformer.rotation,
      deformer.translation,
    );
  }

  const { bounds, cols, rows, interpolation } = deformer.node;
  const u = (pt[0] - bounds.x) / bounds.width;
  const v = (pt[1] - bounds.y) / bounds.height;
  return evaluateWarpPoint(u, v, cols, rows, deformer.controlPoints, interpolation);
}

/**
 * Inverts a single evaluated transform step (analytical for RotationDeformer & MeshNode,
 * bounded Newton-Raphson for WarpDeformer).
 */
export function invertSingleTransformStep(
  pt: Vec2,
  step: EvaluatedTransformStep,
): Vec2 {
  if (step.type === "rotation_deformer") {
    return invertPivotAffine(
      pt,
      step.position,
      step.scale,
      step.rotation,
      step.translation ?? [0, 0],
    );
  }

  if (step.type === "mesh") {
    return invertPivotAffine(
      pt,
      step.pivot,
      step.scale,
      step.rotation,
      step.translation,
    );
  }

  const { bounds, cols, rows, interpolation } = step.node;
  let u = (pt[0] - bounds.x) / bounds.width;
  let v = (pt[1] - bounds.y) / bounds.height;
  const eps = 1e-4;
  const maxIter = 24;

  for (let iter = 0; iter < maxIter; iter++) {
    const f = evaluateWarpPoint(u, v, cols, rows, step.controlPoints, interpolation);
    const errX = pt[0] - f[0];
    const errY = pt[1] - f[1];
    const err2 = errX * errX + errY * errY;
    if (err2 < 1e-10) break;

    const fu = evaluateWarpPoint(u + eps, v, cols, rows, step.controlPoints, interpolation);
    const fv = evaluateWarpPoint(u, v + eps, cols, rows, step.controlPoints, interpolation);
    const j00 = (fu[0] - f[0]) / eps;
    const j10 = (fu[1] - f[1]) / eps;
    const j01 = (fv[0] - f[0]) / eps;
    const j11 = (fv[1] - f[1]) / eps;
    const det = j00 * j11 - j01 * j10;
    if (Math.abs(det) < 1e-8) break;

    let du = (j11 * errX - j01 * errY) / det;
    let dv = (-j10 * errX + j00 * errY) / det;

    // Bound step size per iteration
    const maxStep = Math.max(Math.abs(du), Math.abs(dv));
    if (maxStep > 0.5) {
      const s = 0.5 / maxStep;
      du *= s;
      dv *= s;
    }

    let alpha = 1;
    let accepted = false;
    for (let ls = 0; ls < 4; ls++) {
      const nu = Math.max(-1, Math.min(2, u + alpha * du));
      const nv = Math.max(-1, Math.min(2, v + alpha * dv));
      const nf = evaluateWarpPoint(nu, nv, cols, rows, step.controlPoints, interpolation);
      const nx = pt[0] - nf[0];
      const ny = pt[1] - nf[1];
      if (nx * nx + ny * ny <= err2 + 1e-12) {
        u = nu;
        v = nv;
        accepted = true;
        break;
      }
      alpha *= 0.5;
    }
    if (!accepted) {
      u = Math.max(-1, Math.min(2, u + alpha * du));
      v = Math.max(-1, Math.min(2, v + alpha * dv));
    }
  }

  return [bounds.x + u * bounds.width, bounds.y + v * bounds.height];
}

/**
 * Applies a chain of ancestor transforms/deformers ordered from nearest parent to root.
 */
export function applyDeformerChain(pt: Vec2, chain: EvaluatedTransformStep[]): Vec2 {
  let cur: Vec2 = [pt[0], pt[1]];
  for (let i = 0; i < chain.length; i++) {
    cur = applySingleDeformer(cur, chain[i]);
  }
  return cur;
}

/**
 * Inverts a chain of ancestor transforms/deformers ordered from nearest parent to root
 * (applying inverses in reverse order: root down to nearest parent).
 */
export function invertDeformerChain(pt: Vec2, chain: EvaluatedTransformStep[]): Vec2 {
  let cur: Vec2 = [pt[0], pt[1]];
  for (let i = chain.length - 1; i >= 0; i--) {
    cur = invertSingleTransformStep(cur, chain[i]);
  }
  return cur;
}
