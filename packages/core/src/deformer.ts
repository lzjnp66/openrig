import { RotationDeformerNode, Vec2, WarpDeformerNode } from "@openrig/spec";

export interface EvaluatedRotationDeformer {
  type: "rotation_deformer";
  node: RotationDeformerNode;
  position: Vec2;
  rotation: number;
  scale: Vec2;
}

export interface EvaluatedWarpDeformer {
  type: "warp_deformer";
  node: WarpDeformerNode;
  controlPoints: Vec2[];
}

export type EvaluatedDeformer = EvaluatedRotationDeformer | EvaluatedWarpDeformer;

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

export function applySingleDeformer(
  pt: Vec2,
  deformer: EvaluatedDeformer,
): Vec2 {
  if (deformer.type === "rotation_deformer") {
    const [px, py] = deformer.position;
    const [sx, sy] = deformer.scale;
    const rad = (deformer.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = (pt[0] - px) * sx;
    const dy = (pt[1] - py) * sy;
    return [px + dx * cos - dy * sin, py + dx * sin + dy * cos];
  }

  const { bounds, cols, rows, interpolation } = deformer.node;
  const u = (pt[0] - bounds.x) / bounds.width;
  const v = (pt[1] - bounds.y) / bounds.height;
  return evaluateWarpPoint(u, v, cols, rows, deformer.controlPoints, interpolation);
}

/**
 * Applies a chain of ancestor deformers ordered from nearest parent to root.
 */
export function applyDeformerChain(pt: Vec2, chain: EvaluatedDeformer[]): Vec2 {
  let cur: Vec2 = [pt[0], pt[1]];
  for (let i = 0; i < chain.length; i++) {
    cur = applySingleDeformer(cur, chain[i]);
  }
  return cur;
}
