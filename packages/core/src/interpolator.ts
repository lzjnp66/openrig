import {
  Color4,
  CubicBezierCurve,
  DEFAULT_MULTIPLY_COLOR,
  DEFAULT_SCREEN_COLOR,
  KeyformBinding,
  KeyformCurve,
  KeyformCurvePreset,
  KeyformProperty,
  KeyformValue,
  OpenRigProject,
  SceneOp,
  Vec2,
} from "@openrig/spec";
import { getMeshVertexCount } from "./mesh.js";

export type EvaluatedPropertyMap = Map<
  string,
  Partial<Record<KeyformProperty, KeyformValue>>
>;

export const KEYFORM_CURVE_PRESETS: Record<
  Exclude<KeyformCurvePreset, "linear" | "step">,
  CubicBezierCurve
> = {
  ease_in: [0.42, 0, 1, 1],
  ease_out: [0, 0, 0.58, 1],
  ease_in_out: [0.42, 0, 0.58, 1],
};

function evaluateCubicBezier(t: number, curve: CubicBezierCurve): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const [x1, y1, x2, y2] = curve;
  if (x1 === y1 && x2 === y2) return t;

  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;

  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;

  const sampleX = (u: number) => ((ax * u + bx) * u + cx) * u;
  const sampleY = (u: number) => ((ay * u + by) * u + cy) * u;
  const sampleDX = (u: number) => (3 * ax * u + 2 * bx) * u + cx;

  let lo = 0;
  let hi = 1;
  let u = t;

  for (let i = 0; i < 8; i++) {
    const x = sampleX(u);
    const err = x - t;
    if (Math.abs(err) < 1e-7) {
      return sampleY(u);
    }
    if (err < 0) lo = u;
    else hi = u;

    const dx = sampleDX(u);
    if (Math.abs(dx) < 1e-6) {
      u = (lo + hi) * 0.5;
    } else {
      const next = u - err / dx;
      u = next > lo && next < hi ? next : (lo + hi) * 0.5;
    }
  }

  for (let i = 0; i < 24; i++) {
    const x = sampleX(u);
    const err = x - t;
    if (Math.abs(err) < 1e-7) break;
    if (err < 0) lo = u;
    else hi = u;
    u = (lo + hi) * 0.5;
  }

  return sampleY(u);
}

/**
 * Maps a normalized segment progress `t` through a keyform easing curve.
 */
export function evaluateCurve(t: number, curve?: KeyformCurve): number {
  if (!curve || curve === "linear") return t;
  if (curve === "step") return t >= 1 ? 1 : 0;
  if (typeof curve === "string") {
    return evaluateCubicBezier(t, KEYFORM_CURVE_PRESETS[curve]);
  }
  return evaluateCubicBezier(t, curve);
}

function isVec2(val: KeyformValue): val is Vec2 {
  return (
    Array.isArray(val) &&
    val.length === 2 &&
    typeof val[0] === "number" &&
    typeof val[1] === "number"
  );
}

function isColor4(val: KeyformValue): val is Color4 {
  return (
    Array.isArray(val) &&
    val.length === 4 &&
    typeof val[0] === "number" &&
    typeof val[1] === "number" &&
    typeof val[2] === "number" &&
    typeof val[3] === "number"
  );
}

function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

function cloneValue(val: KeyformValue): KeyformValue {
  if (typeof val === "number") return val;
  if (isVec2(val)) return [val[0], val[1]];
  if (isColor4(val)) return [val[0], val[1], val[2], val[3]];
  return (val as Vec2[]).map((pt): Vec2 => [pt[0], pt[1]]);
}

function lerpValue(a: KeyformValue, b: KeyformValue, t: number): KeyformValue {
  if (typeof a === "number" && typeof b === "number") {
    return a + (b - a) * t;
  }
  if (isVec2(a) && isVec2(b)) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  if (isColor4(a) && isColor4(b)) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
      a[3] + (b[3] - a[3]) * t,
    ];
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

function pickClosestCurve(
  bindings: KeyformBinding[],
  axes: string[],
  startAxisIndex: number,
  paramValues: Record<string, number>,
): KeyformCurve | undefined {
  let bestCurve: KeyformCurve | undefined;
  let bestDistSq = Infinity;
  for (const b of bindings) {
    if (b.curve === undefined) continue;
    if (startAxisIndex >= axes.length) return b.curve;
    let distSq = 0;
    for (let i = startAxisIndex; i < axes.length; i++) {
      const ax = axes[i];
      const diff = (b.coords[ax] ?? 0) - (paramValues[ax] ?? 0);
      distSq += diff * diff;
    }
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestCurve = b.curve;
    }
  }
  return bestCurve;
}

function resolveSegmentCurve(
  loBindings: KeyformBinding[],
  hiBindings: KeyformBinding[],
  isLastSegment: boolean,
  axes: string[],
  nextAxisIndex: number,
  paramValues: Record<string, number>,
): KeyformCurve | undefined {
  const fromLo = pickClosestCurve(loBindings, axes, nextAxisIndex, paramValues);
  if (fromLo !== undefined) return fromLo;
  if (isLastSegment) {
    return pickClosestCurve(hiBindings, axes, nextAxisIndex, paramValues);
  }
  return undefined;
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
  const isLastSegment = hi === sorted[sorted.length - 1];
  const segmentCurve = resolveSegmentCurve(
    loBindings,
    hiBindings,
    isLastSegment,
    axes,
    axisIndex + 1,
    paramValues,
  );
  const easedT = evaluateCurve(t, segmentCurve);
  if (easedT === 0) return valLo;
  if (easedT === 1) return valHi;
  return lerpValue(valLo, valHi, easedT);
}

function combinePropertyValues(
  property: KeyformProperty,
  a: KeyformValue,
  b: KeyformValue,
): KeyformValue {
  if (property === "scale" && isVec2(a) && isVec2(b)) {
    return [a[0] * b[0], a[1] * b[1]];
  }
  if (property === "multiplyColor" && isColor4(a) && isColor4(b)) {
    return [a[0] * b[0], a[1] * b[1], a[2] * b[2], a[3] * b[3]];
  }
  if (property === "screenColor" && isColor4(a) && isColor4(b)) {
    return [
      clamp01(a[0] + b[0] - a[0] * b[0]),
      clamp01(a[1] + b[1] - a[1] * b[1]),
      clamp01(a[2] + b[2] - a[2] * b[2]),
      clamp01(a[3] + b[3] - a[3] * b[3]),
    ];
  }
  if (property === "opacity" && typeof a === "number" && typeof b === "number") {
    return a * b;
  }
  if (
    (property === "rotation" || property === "drawOrder") &&
    typeof a === "number" &&
    typeof b === "number"
  ) {
    return a + b;
  }
  if (property === "position" && isVec2(a) && isVec2(b)) {
    return [a[0] + b[0], a[1] + b[1]];
  }
  if (
    (property === "warp_deltas" || property === "vertex_deltas") &&
    Array.isArray(a) &&
    Array.isArray(b)
  ) {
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
 * (add for position/rotation/drawOrder/warp_deltas/vertex_deltas, multiply for scale/opacity).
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

export interface CornerSynthesisAxis {
  paramId: string;
  center?: number;
}

export type CornerSynthesisOptions =
  | {
      targetId: string;
      property: KeyformProperty;
      paramX: string;
      paramY: string;
      centerX?: number;
      centerY?: number;
      axes?: never;
      centers?: never;
    }
  | {
      targetId: string;
      property: KeyformProperty;
      axes: Array<string | CornerSynthesisAxis>;
      centers?: Record<string, number>;
      paramX?: never;
      paramY?: never;
      centerX?: never;
      centerY?: never;
    };

function defaultIdentityForProperty(
  property: KeyformProperty,
  sample?: KeyformValue,
): KeyformValue {
  if (property === "rotation" || property === "drawOrder") return 0;
  if (property === "opacity") return 1;
  if (property === "position") return [0, 0];
  if (property === "scale") return [1, 1];
  if (property === "multiplyColor") return [...DEFAULT_MULTIPLY_COLOR] as Color4;
  if (property === "screenColor") return [...DEFAULT_SCREEN_COLOR] as Color4;
  if (property === "warp_deltas" || property === "vertex_deltas") {
    const len = Array.isArray(sample) ? sample.length : 0;
    const out: Vec2[] = [];
    for (let i = 0; i < len; i++) out.push([0, 0]);
    return out;
  }
  return 0;
}

function normNum(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

function makeCoordKey(coords: number[]): string {
  return coords.join("\0");
}

function synthesizeCornerFromLattice(
  property: KeyformProperty,
  coord: number[],
  centers: number[],
  diffAxes: number[],
  vc: KeyformValue,
  gridMap: Map<string, KeyformValue>,
): KeyformValue {
  const m = diffAxes.length;
  if (m === 0) return cloneValue(vc);

  const getAxisVal = (axisIdx: number): KeyformValue => {
    const axisCoord = centers.slice();
    axisCoord[axisIdx] = coord[axisIdx];
    return gridMap.get(makeCoordKey(axisCoord)) ?? vc;
  };

  if (m > 8) {
    // Guard against combinatorial explosion in extreme high-D grids by summing/multiplying 1D axes.
    if (property === "rotation" || property === "drawOrder") {
      const c = typeof vc === "number" ? vc : 0;
      let acc = c;
      for (const idx of diffAxes) {
        const v = getAxisVal(idx);
        acc += (typeof v === "number" ? v : c) - c;
      }
      return acc;
    }
    if (property === "opacity") {
      const c = typeof vc === "number" ? vc : 1;
      if (Math.abs(c) < 1e-8) {
        let prod = 1;
        for (const idx of diffAxes) {
          const v = getAxisVal(idx);
          prod *= typeof v === "number" ? v : 1;
        }
        return prod;
      }
      let prod = c;
      for (const idx of diffAxes) {
        const v = getAxisVal(idx);
        prod *= (typeof v === "number" ? v : c) / c;
      }
      return prod;
    }
    if (property === "position") {
      const c: Vec2 = isVec2(vc) ? vc : [0, 0];
      let ox = c[0];
      let oy = c[1];
      for (const idx of diffAxes) {
        const v = getAxisVal(idx);
        const pt: Vec2 = isVec2(v) ? v : c;
        ox += pt[0] - c[0];
        oy += pt[1] - c[1];
      }
      return [ox, oy];
    }
    if (property === "scale") {
      const c: Vec2 = isVec2(vc) ? vc : [1, 1];
      const out: Vec2 = [
        Math.abs(c[0]) < 1e-8 ? 1 : c[0],
        Math.abs(c[1]) < 1e-8 ? 1 : c[1],
      ];
      for (const idx of diffAxes) {
        const v = getAxisVal(idx);
        const pt: Vec2 = isVec2(v) ? v : c;
        out[0] *= Math.abs(c[0]) < 1e-8 ? pt[0] : pt[0] / c[0];
        out[1] *= Math.abs(c[1]) < 1e-8 ? pt[1] : pt[1] / c[1];
      }
      return out;
    }
    if (property === "multiplyColor") {
      const c: Color4 = isColor4(vc) ? vc : DEFAULT_MULTIPLY_COLOR;
      const out: Color4 = [
        Math.abs(c[0]) < 1e-8 ? 1 : c[0],
        Math.abs(c[1]) < 1e-8 ? 1 : c[1],
        Math.abs(c[2]) < 1e-8 ? 1 : c[2],
        Math.abs(c[3]) < 1e-8 ? 1 : c[3],
      ];
      for (const idx of diffAxes) {
        const v = getAxisVal(idx);
        const col: Color4 = isColor4(v) ? v : c;
        for (let comp = 0; comp < 4; comp++) {
          out[comp] *= Math.abs(c[comp]) < 1e-8 ? col[comp] : col[comp] / c[comp];
        }
      }
      return [clamp01(out[0]), clamp01(out[1]), clamp01(out[2]), clamp01(out[3])];
    }
    if (property === "screenColor") {
      const c: Color4 = isColor4(vc) ? vc : DEFAULT_SCREEN_COLOR;
      const out: Color4 = [c[0], c[1], c[2], c[3]];
      for (const idx of diffAxes) {
        const v = getAxisVal(idx);
        const col: Color4 = isColor4(v) ? v : c;
        for (let comp = 0; comp < 4; comp++) {
          out[comp] += col[comp] - c[comp];
        }
      }
      return [clamp01(out[0]), clamp01(out[1]), clamp01(out[2]), clamp01(out[3])];
    }
    if (property === "warp_deltas" || property === "vertex_deltas") {
      const arrC = Array.isArray(vc) ? (vc as Vec2[]) : [];
      let len = arrC.length;
      const axisArrs = diffAxes.map((idx) => {
        const v = getAxisVal(idx);
        const arr = Array.isArray(v) ? (v as Vec2[]) : arrC;
        if (arr.length > len) len = arr.length;
        return arr;
      });
      const out: Vec2[] = new Array(len);
      for (let i = 0; i < len; i++) {
        const c = arrC[i] ?? [0, 0];
        let ox = c[0];
        let oy = c[1];
        for (const arr of axisArrs) {
          const p = arr[i] ?? c;
          ox += p[0] - c[0];
          oy += p[1] - c[1];
        }
        out[i] = [ox, oy];
      }
      return out;
    }
    return cloneValue(vc);
  }

  // Boolean lattice inclusion-exclusion over all proper subsets S ⊂ M:
  // sign(S) = (-1)^(|M| - |S| - 1).
  const properCount = (1 << m) - 1;
  const subsets: Array<{ sign: number; val: KeyformValue }> = new Array(properCount);
  const subCoord = centers.slice();
  for (let mask = 0; mask < properCount; mask++) {
    let subsetSize = 0;
    for (let j = 0; j < m; j++) {
      if ((mask & (1 << j)) !== 0) {
        subCoord[diffAxes[j]] = coord[diffAxes[j]];
        subsetSize++;
      } else {
        subCoord[diffAxes[j]] = centers[diffAxes[j]];
      }
    }
    const sign = (m - subsetSize - 1) % 2 === 0 ? 1 : -1;
    subsets[mask] = {
      sign,
      val: gridMap.get(makeCoordKey(subCoord)) ?? vc,
    };
  }

  if (property === "rotation" || property === "drawOrder") {
    const c = typeof vc === "number" ? vc : 0;
    let sum = 0;
    for (const entry of subsets) {
      const v = typeof entry.val === "number" ? entry.val : c;
      sum += entry.sign * v;
    }
    return sum;
  }

  if (property === "opacity") {
    const c = typeof vc === "number" ? vc : 1;
    let prod = 1;
    let zeroDenom = false;
    for (const entry of subsets) {
      const v = typeof entry.val === "number" ? entry.val : c;
      if (entry.sign < 0) {
        if (Math.abs(v) < 1e-8) {
          zeroDenom = true;
          break;
        }
        prod /= v;
      } else {
        prod *= v;
      }
    }
    if (zeroDenom) {
      let fb = 1;
      for (const idx of diffAxes) {
        const v = getAxisVal(idx);
        fb *= typeof v === "number" ? v : c;
      }
      return fb;
    }
    return prod;
  }

  if (property === "position") {
    const c: Vec2 = isVec2(vc) ? vc : [0, 0];
    let ox = 0;
    let oy = 0;
    for (const entry of subsets) {
      const pt: Vec2 = isVec2(entry.val) ? entry.val : c;
      ox += entry.sign * pt[0];
      oy += entry.sign * pt[1];
    }
    return [ox, oy];
  }

  if (property === "scale") {
    const c: Vec2 = isVec2(vc) ? vc : [1, 1];
    const out: Vec2 = [1, 1];
    for (let comp = 0; comp < 2; comp++) {
      let prod = 1;
      let zeroDenom = false;
      for (const entry of subsets) {
        const pt: Vec2 = isVec2(entry.val) ? entry.val : c;
        const v = pt[comp];
        if (entry.sign < 0) {
          if (Math.abs(v) < 1e-8) {
            zeroDenom = true;
            break;
          }
          prod /= v;
        } else {
          prod *= v;
        }
      }
      if (zeroDenom) {
        let fb = 1;
        for (const idx of diffAxes) {
          const v = getAxisVal(idx);
          const pt: Vec2 = isVec2(v) ? v : c;
          fb *= pt[comp];
        }
        out[comp] = fb;
      } else {
        out[comp] = prod;
      }
    }
    return out;
  }

  if (property === "multiplyColor") {
    const c: Color4 = isColor4(vc) ? vc : DEFAULT_MULTIPLY_COLOR;
    const out: Color4 = [1, 1, 1, 1];
    for (let comp = 0; comp < 4; comp++) {
      let prod = 1;
      let zeroDenom = false;
      for (const entry of subsets) {
        const col: Color4 = isColor4(entry.val) ? entry.val : c;
        const v = col[comp];
        if (entry.sign < 0) {
          if (Math.abs(v) < 1e-8) {
            zeroDenom = true;
            break;
          }
          prod /= v;
        } else {
          prod *= v;
        }
      }
      if (zeroDenom) {
        let fb = 1;
        for (const idx of diffAxes) {
          const v = getAxisVal(idx);
          const col: Color4 = isColor4(v) ? v : c;
          fb *= col[comp];
        }
        out[comp] = clamp01(fb);
      } else {
        out[comp] = clamp01(prod);
      }
    }
    return out;
  }

  if (property === "screenColor") {
    const c: Color4 = isColor4(vc) ? vc : DEFAULT_SCREEN_COLOR;
    const out: Color4 = [0, 0, 0, 0];
    for (const entry of subsets) {
      const col: Color4 = isColor4(entry.val) ? entry.val : c;
      for (let comp = 0; comp < 4; comp++) {
        out[comp] += entry.sign * col[comp];
      }
    }
    return [clamp01(out[0]), clamp01(out[1]), clamp01(out[2]), clamp01(out[3])];
  }

  if (property === "warp_deltas" || property === "vertex_deltas") {
    const arrC = Array.isArray(vc) ? (vc as Vec2[]) : [];
    let len = arrC.length;
    for (const entry of subsets) {
      if (Array.isArray(entry.val) && entry.val.length > len) {
        len = entry.val.length;
      }
    }
    const out: Vec2[] = new Array(len);
    for (let i = 0; i < len; i++) {
      const c = arrC[i] ?? [0, 0];
      let ox = 0;
      let oy = 0;
      for (const entry of subsets) {
        const arr = Array.isArray(entry.val) ? (entry.val as Vec2[]) : arrC;
        const pt = arr[i] ?? c;
        ox += entry.sign * pt[0];
        oy += entry.sign * pt[1];
      }
      out[i] = [ox, oy];
    }
    return out;
  }

  return cloneValue(vc);
}

/**
 * Builds reversible SceneOp[] to fold lower-dimensional keyforms on 2D or 3D+ parameter
 * axes into a complete Cartesian keyform table, synthesizing missing diagonal corners via
 * Boolean lattice inclusion-exclusion while preserving explicitly authored full-D corners
 * and removing folded lower-dimensional bindings.
 */
export function buildCornerSynthesisOps(
  project: OpenRigProject,
  options: CornerSynthesisOptions,
): SceneOp[] {
  const { targetId, property } = options;
  const paramDefaultMap = new Map<string, number>();
  for (const p of project.parameters) {
    paramDefaultMap.set(p.id, p.default);
  }

  let axisSpecs: Array<{ paramId: string; center: number }>;
  if ("axes" in options && options.axes) {
    axisSpecs = options.axes.map((entry) => {
      if (typeof entry === "string") {
        return {
          paramId: entry,
          center: normNum(options.centers?.[entry] ?? paramDefaultMap.get(entry) ?? 0),
        };
      }
      return {
        paramId: entry.paramId,
        center: normNum(
          entry.center ?? options.centers?.[entry.paramId] ?? paramDefaultMap.get(entry.paramId) ?? 0,
        ),
      };
    });
  } else {
    axisSpecs = [
      { paramId: options.paramX, center: normNum(options.centerX ?? 0) },
      { paramId: options.paramY, center: normNum(options.centerY ?? 0) },
    ];
  }

  const d = axisSpecs.length;
  if (d < 2) return [];
  const axisSet = new Set<string>();
  const axisIndexMap = new Map<string, number>();
  for (let i = 0; i < d; i++) {
    const id = axisSpecs[i].paramId;
    if (!id || axisSet.has(id)) return [];
    axisSet.add(id);
    axisIndexMap.set(id, i);
  }

  const centers = axisSpecs.map((a) => a.center);
  const subDim: Array<{ kf: KeyformBinding; keyCount: number }> = [];
  const fullDim: KeyformBinding[] = [];
  let sampleVal: KeyformValue | undefined;

  for (const kf of project.keyforms) {
    if (kf.targetId !== targetId || kf.property !== property) continue;
    const keys = Object.keys(kf.coords);
    if (keys.length === 0) continue;
    if (!keys.every((k) => axisSet.has(k))) continue;

    if (sampleVal === undefined) sampleVal = kf.value;
    if (keys.length < d) {
      subDim.push({ kf, keyCount: keys.length });
    } else {
      fullDim.push(kf);
    }
  }

  if (subDim.length === 0 && fullDim.length === 0) {
    return [];
  }

  subDim.sort((a, b) => a.keyCount - b.keyCount);

  const axisValueSets: Set<number>[] = centers.map((c) => new Set<number>([c]));
  const gridMap = new Map<string, KeyformValue>();
  const curveMap = new Map<string, KeyformCurve>();
  const explicitKeys = new Set<string>();

  for (const { kf } of subDim) {
    const coord = centers.slice();
    for (const [paramId, rawVal] of Object.entries(kf.coords)) {
      const idx = axisIndexMap.get(paramId)!;
      const v = normNum(rawVal);
      coord[idx] = v;
      axisValueSets[idx].add(v);
    }
    const key = makeCoordKey(coord);
    gridMap.set(key, cloneValue(kf.value));
    if (kf.curve !== undefined) {
      curveMap.set(key, Array.isArray(kf.curve) ? ([...kf.curve] as CubicBezierCurve) : kf.curve);
    }
  }

  for (const kf of fullDim) {
    const coord = centers.slice();
    for (const [paramId, rawVal] of Object.entries(kf.coords)) {
      const idx = axisIndexMap.get(paramId)!;
      const v = normNum(rawVal);
      coord[idx] = v;
      axisValueSets[idx].add(v);
    }
    const key = makeCoordKey(coord);
    gridMap.set(key, cloneValue(kf.value));
    explicitKeys.add(key);
  }

  // Ensure delta identities match target control point / vertex count if no sample binding exists
  if (sampleVal === undefined) {
    const node = project.nodes.find((n) => n.id === targetId);
    if (property === "warp_deltas" && node && node.type === "warp_deformer") {
      sampleVal = node.controlPoints.map((): Vec2 => [0, 0]);
    } else if (property === "vertex_deltas" && node && node.type === "mesh") {
      const count = getMeshVertexCount(node.meshSpec);
      sampleVal = Array.from({ length: count }, (): Vec2 => [0, 0]);
    }
  }

  const centerKey = makeCoordKey(centers);
  const vc = gridMap.get(centerKey) ?? defaultIdentityForProperty(property, sampleVal);
  if (!gridMap.has(centerKey)) {
    gridMap.set(centerKey, cloneValue(vc));
  }

  const sortedAxes = axisValueSets.map((s) => Array.from(s).sort((a, b) => a - b));
  const allCoords: number[][] = [];
  const currentCoord = new Array<number>(d);
  const buildCartesian = (idx: number) => {
    if (idx === d) {
      allCoords.push(currentCoord.slice());
      return;
    }
    const vals = sortedAxes[idx];
    for (let i = 0; i < vals.length; i++) {
      currentCoord[idx] = vals[i];
      buildCartesian(idx + 1);
    }
  };
  buildCartesian(0);

  // Synthesize missing grid points in ascending Hamming-weight order so every proper subset
  // of diffAxes is already resolved before higher-order corners reference it.
  const missingByWeight = allCoords
    .map((coord) => {
      const diffAxes: number[] = [];
      for (let i = 0; i < d; i++) {
        if (coord[i] !== centers[i]) diffAxes.push(i);
      }
      return { coord, diffAxes, key: makeCoordKey(coord) };
    })
    .filter((entry) => !gridMap.has(entry.key))
    .sort((a, b) => a.diffAxes.length - b.diffAxes.length);

  for (const entry of missingByWeight) {
    const synthesized = synthesizeCornerFromLattice(
      property,
      entry.coord,
      centers,
      entry.diffAxes,
      vc,
      gridMap,
    );
    gridMap.set(entry.key, synthesized);
  }

  const ops: SceneOp[] = [];
  for (const { kf } of subDim) {
    ops.push({ op: "remove_keyform", keyformId: kf.id });
  }

  for (const coord of allCoords) {
    const key = makeCoordKey(coord);
    if (explicitKeys.has(key)) continue;

    const coordsObj: Record<string, number> = {};
    const slugParts: string[] = [];
    for (let i = 0; i < d; i++) {
      coordsObj[axisSpecs[i].paramId] = coord[i];
      slugParts.push(`${axisSpecs[i].paramId}_${coord[i]}`);
    }

    const value = cloneValue(gridMap.get(key) ?? vc);
    const curve = curveMap.get(key);
    const keyform: KeyformBinding = {
      id: `synth_${targetId}_${property}_${slugParts.join("_")}`,
      targetId,
      property,
      coords: coordsObj,
      value,
      ...(curve !== undefined ? { curve } : {}),
    };

    ops.push({ op: "set_keyform", keyform });
  }

  return ops;
}
