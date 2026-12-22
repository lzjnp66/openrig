import {
  KeyformBinding,
  KeyformProperty,
  KeyformValue,
  OpenRigProject,
  SceneOp,
  Vec2,
} from "@openrig/spec";

export type EvaluatedPropertyMap = Map<
  string,
  Partial<Record<KeyformProperty, KeyformValue>>
>;

function cloneValue(val: KeyformValue): KeyformValue {
  if (typeof val === "number") return val;
  if (val.length === 2 && typeof val[0] === "number" && typeof val[1] === "number") {
    return [val[0], val[1]];
  }
  return (val as Vec2[]).map((pt): Vec2 => [pt[0], pt[1]]);
}

function isVec2(val: KeyformValue): val is Vec2 {
  return (
    Array.isArray(val) &&
    val.length === 2 &&
    typeof val[0] === "number" &&
    typeof val[1] === "number"
  );
}

function lerpValue(a: KeyformValue, b: KeyformValue, t: number): KeyformValue {
  if (typeof a === "number" && typeof b === "number") {
    return a + (b - a) * t;
  }
  if (isVec2(a) && isVec2(b)) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const arrA = a as Vec2[];
    const arrB = b as Vec2[];
    const len = Math.min(arrA.length, arrB.length);
    const out: Vec2[] = new Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = [
        arrA[i][0] + (arrB[i][0] - arrA[i][0]) * t,
        arrA[i][1] + (arrB[i][1] - arrA[i][1]) * t,
      ];
    }
    return out;
  }
  return cloneValue(t < 0.5 ? a : b);
}

function findBracketingKeys(sorted: number[], target: number): [number, number, number] {
  if (sorted.length === 1 || target <= sorted[0]) {
    return [sorted[0], sorted[0], 0];
  }
  const last = sorted[sorted.length - 1];
  if (target >= last) {
    return [last, last, 0];
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const lo = sorted[i];
    const hi = sorted[i + 1];
    if (target >= lo && target <= hi) {
      const span = hi - lo;
      return [lo, hi, span === 0 ? 0 : (target - lo) / span];
    }
  }
  return [last, last, 0];
}

function selectAxisBindings(
  bindings: KeyformBinding[],
  axis: string,
  targetCoord: number,
): KeyformBinding[] {
  const exact = bindings.filter((b) => b.coords[axis] === targetCoord);
  if (exact.length > 0) return exact;

  // Sparse/incomplete grid fallback: pick bindings matching the closest available coordinate on this axis
  let bestCoord: number | undefined;
  let bestDist = Infinity;
  for (const b of bindings) {
    const coord = b.coords[axis];
    if (coord === undefined) continue;
    const dist = Math.abs(coord - targetCoord);
    if (dist < bestDist) {
      bestDist = dist;
      bestCoord = coord;
    }
  }
  if (bestCoord === undefined) return bindings;
  return bindings.filter((b) => b.coords[axis] === bestCoord);
}

function interpolateRecursive(
  bindings: KeyformBinding[],
  axes: string[],
  axisIndex: number,
  paramValues: Record<string, number>,
): KeyformValue {
  if (bindings.length === 1) {
    return cloneValue(bindings[0].value);
  }
  if (axisIndex >= axes.length) {
    return cloneValue(bindings[bindings.length - 1].value);
  }

  const axis = axes[axisIndex];
  const uniqueSet = new Set<number>();
  for (const b of bindings) {
    if (axis in b.coords) uniqueSet.add(b.coords[axis]);
  }
  if (uniqueSet.size <= 1) {
    return interpolateRecursive(bindings, axes, axisIndex + 1, paramValues);
  }

  const sorted = Array.from(uniqueSet).sort((a, b) => a - b);
  const current = paramValues[axis] ?? 0;
  const [lo, hi, t] = findBracketingKeys(sorted, current);

  const loBindings = selectAxisBindings(bindings, axis, lo);
  const valLo = interpolateRecursive(
    loBindings,
    axes,
    axisIndex + 1,
    paramValues,
  );
  if (lo === hi || t === 0) return valLo;

  const hiBindings = selectAxisBindings(bindings, axis, hi);
  const valHi = interpolateRecursive(
    hiBindings,
    axes,
    axisIndex + 1,
    paramValues,
  );
  return lerpValue(valLo, valHi, t);
}

function combinePropertyValues(
  property: KeyformProperty,
  a: KeyformValue,
  b: KeyformValue,
): KeyformValue {
  if (property === "scale" && isVec2(a) && isVec2(b)) {
    return [a[0] * b[0], a[1] * b[1]];
  }
  if (property === "opacity" && typeof a === "number" && typeof b === "number") {
    return a * b;
  }
  if (property === "rotation" && typeof a === "number" && typeof b === "number") {
    return a + b;
  }
  if (property === "position" && isVec2(a) && isVec2(b)) {
    return [a[0] + b[0], a[1] + b[1]];
  }
  if (property === "warp_deltas" && Array.isArray(a) && Array.isArray(b)) {
    const arrA = a as Vec2[];
    const arrB = b as Vec2[];
    const len = Math.max(arrA.length, arrB.length);
    const out: Vec2[] = new Array(len);
    for (let i = 0; i < len; i++) {
      const pa = arrA[i] ?? [0, 0];
      const pb = arrB[i] ?? [0, 0];
      out[i] = [pa[0] + pb[0], pa[1] + pb[1]];
    }
    return out;
  }
  return cloneValue(b);
}

/**
 * Evaluates all keyform bindings using recursive N-D multilinear interpolation.
 * Bindings that share the same (targetId, property) but use distinct parameter-axis
 * signatures (e.g. breath vs head_parallax vs blink) evaluate independently and compose
 * (add for position/rotation/warp_deltas, multiply for scale/opacity).
 */
export function evaluateKeyforms(
  keyforms: KeyformBinding[],
  paramValues: Record<string, number>,
): EvaluatedPropertyMap {
  // Group by (targetId, property, sorted parameter signature)
  const grouped = new Map<string, { targetId: string; property: KeyformProperty; axes: string[]; list: KeyformBinding[] }>();
  for (const kf of keyforms) {
    const axes = Object.keys(kf.coords).sort();
    const sig = axes.join(",");
    const key = `${kf.targetId}\0${kf.property}\0${sig}`;
    const entry = grouped.get(key);
    if (entry) entry.list.push(kf);
    else grouped.set(key, { targetId: kf.targetId, property: kf.property, axes, list: [kf] });
  }

  const result: EvaluatedPropertyMap = new Map();
  for (const { targetId, property, axes, list } of grouped.values()) {
    const val = interpolateRecursive(list, axes, 0, paramValues);
    let propMap = result.get(targetId);
    if (!propMap) {
      propMap = {};
      result.set(targetId, propMap);
    }
    const existing = propMap[property];
    propMap[property] = existing === undefined ? val : combinePropertyValues(property, existing, val);
  }

  return result;
}

export interface CornerSynthesisOptions {
  targetId: string;
  property: KeyformProperty;
  paramX: string;
  paramY: string;
  centerX?: number;
  centerY?: number;
}

function defaultIdentityForProperty(
  property: KeyformProperty,
  sample?: KeyformValue,
): KeyformValue {
  if (property === "rotation") return 0;
  if (property === "opacity") return 1;
  if (property === "position") return [0, 0];
  if (property === "scale") return [1, 1];
  if (property === "warp_deltas") {
    const len = Array.isArray(sample) ? sample.length : 0;
    const out: Vec2[] = [];
    for (let i = 0; i < len; i++) out.push([0, 0]);
    return out;
  }
  return 0;
}

function synthesizeCornerValue(
  property: KeyformProperty,
  vc: KeyformValue,
  vx: KeyformValue,
  vy: KeyformValue,
): KeyformValue {
  if (property === "rotation") {
    const c = typeof vc === "number" ? vc : 0;
    const x = typeof vx === "number" ? vx : c;
    const y = typeof vy === "number" ? vy : c;
    return c + (x - c) + (y - c);
  }
  if (property === "opacity") {
    const c = typeof vc === "number" ? vc : 1;
    const x = typeof vx === "number" ? vx : c;
    const y = typeof vy === "number" ? vy : c;
    if (Math.abs(c) < 1e-8) return x * y;
    return c * (x / c) * (y / c);
  }
  if (property === "position") {
    const c: Vec2 = isVec2(vc) ? vc : [0, 0];
    const x: Vec2 = isVec2(vx) ? vx : c;
    const y: Vec2 = isVec2(vy) ? vy : c;
    return [c[0] + (x[0] - c[0]) + (y[0] - c[0]), c[1] + (x[1] - c[1]) + (y[1] - c[1])];
  }
  if (property === "scale") {
    const c: Vec2 = isVec2(vc) ? vc : [1, 1];
    const x: Vec2 = isVec2(vx) ? vx : c;
    const y: Vec2 = isVec2(vy) ? vy : c;
    const sx = Math.abs(c[0]) < 1e-8 ? x[0] * y[0] : c[0] * (x[0] / c[0]) * (y[0] / c[0]);
    const sy = Math.abs(c[1]) < 1e-8 ? x[1] * y[1] : c[1] * (x[1] / c[1]) * (y[1] / c[1]);
    return [sx, sy];
  }
  if (property === "warp_deltas") {
    const arrC = Array.isArray(vc) ? (vc as Vec2[]) : [];
    const arrX = Array.isArray(vx) ? (vx as Vec2[]) : arrC;
    const arrY = Array.isArray(vy) ? (vy as Vec2[]) : arrC;
    const len = Math.max(arrC.length, arrX.length, arrY.length);
    const out: Vec2[] = new Array(len);
    for (let i = 0; i < len; i++) {
      const c = arrC[i] ?? [0, 0];
      const x = arrX[i] ?? c;
      const y = arrY[i] ?? c;
      out[i] = [c[0] + (x[0] - c[0]) + (y[0] - c[0]), c[1] + (x[1] - c[1]) + (y[1] - c[1])];
    }
    return out;
  }
  return cloneValue(vc);
}

/**
 * Builds reversible SceneOp[] to fold 1D axis keyforms on (paramX, paramY) into a
 * complete 2D Cartesian keyform table, synthesizing missing diagonal corners while
 * preserving explicitly authored 2D corners and removing folded pure-1D bindings.
 */
export function buildCornerSynthesisOps(
  project: OpenRigProject,
  options: CornerSynthesisOptions,
): SceneOp[] {
  const { targetId, property, paramX, paramY } = options;
  if (!paramX || !paramY || paramX === paramY) return [];

  const cx = options.centerX ?? 0;
  const cy = options.centerY ?? 0;

  const pure1D: KeyformBinding[] = [];
  const explicit2D: KeyformBinding[] = [];
  let sampleVal: KeyformValue | undefined;

  for (const kf of project.keyforms) {
    if (kf.targetId !== targetId || kf.property !== property) continue;
    const keys = Object.keys(kf.coords);
    if (keys.length === 0) continue;
    if (!keys.every((k) => k === paramX || k === paramY)) continue;

    if (sampleVal === undefined) sampleVal = kf.value;
    if (keys.length === 1) {
      pure1D.push(kf);
    } else {
      explicit2D.push(kf);
    }
  }

  if (pure1D.length === 0 && explicit2D.length === 0) {
    return [];
  }

  const normNum = (n: number): number => (Object.is(n, -0) ? 0 : n);
  const normCx = normNum(cx);
  const normCy = normNum(cy);

  const xSet = new Set<number>([normCx]);
  const ySet = new Set<number>([normCy]);
  const gridMap = new Map<string, KeyformValue>();
  const explicitKeys = new Set<string>();

  for (const kf of pure1D) {
    if (paramX in kf.coords) {
      const x = normNum(kf.coords[paramX]);
      xSet.add(x);
      gridMap.set(`${x}\0${normCy}`, cloneValue(kf.value));
    } else if (paramY in kf.coords) {
      const y = normNum(kf.coords[paramY]);
      ySet.add(y);
      gridMap.set(`${normCx}\0${y}`, cloneValue(kf.value));
    }
  }

  for (const kf of explicit2D) {
    const x = normNum(kf.coords[paramX]);
    const y = normNum(kf.coords[paramY]);
    xSet.add(x);
    ySet.add(y);
    const key = `${x}\0${y}`;
    gridMap.set(key, cloneValue(kf.value));
    explicitKeys.add(key);
  }

  // Also ensure warp_deltas identity matches warp deformer control point count if needed
  if (property === "warp_deltas" && sampleVal === undefined) {
    const node = project.nodes.find((n) => n.id === targetId);
    if (node && node.type === "warp_deformer") {
      sampleVal = node.controlPoints.map((): Vec2 => [0, 0]);
    }
  }

  const vc =
    gridMap.get(`${normCx}\0${normCy}`) ?? defaultIdentityForProperty(property, sampleVal);

  const xs = Array.from(xSet).sort((a, b) => a - b);
  const ys = Array.from(ySet).sort((a, b) => a - b);

  const ops: SceneOp[] = [];
  for (const kf of pure1D) {
    ops.push({ op: "remove_keyform", keyformId: kf.id });
  }

  for (const x of xs) {
    for (const y of ys) {
      const key = `${x}\0${y}`;
      if (explicitKeys.has(key)) continue;

      const existing = gridMap.get(key);
      let value: KeyformValue;
      if (existing !== undefined) {
        value = cloneValue(existing);
      } else if (x === normCx && y === normCy) {
        value = cloneValue(vc);
      } else {
        const vx = gridMap.get(`${x}\0${normCy}`) ?? vc;
        const vy = gridMap.get(`${normCx}\0${y}`) ?? vc;
        value = synthesizeCornerValue(property, vc, vx, vy);
      }

      ops.push({
        op: "set_keyform",
        keyform: {
          id: `synth_${targetId}_${property}_${paramX}_${x}_${paramY}_${y}`,
          targetId,
          property,
          coords: { [paramX]: x, [paramY]: y },
          value,
        },
      });
    }
  }

  return ops;
}
