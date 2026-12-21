import { KeyformBinding, KeyformProperty, KeyformValue, Vec2 } from "@openrig/spec";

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

  const loBindings = bindings.filter((b) => (b.coords[axis] ?? lo) === lo);
  const valLo = interpolateRecursive(
    loBindings.length > 0 ? loBindings : bindings,
    axes,
    axisIndex + 1,
    paramValues,
  );
  if (lo === hi || t === 0) return valLo;

  const hiBindings = bindings.filter((b) => (b.coords[axis] ?? hi) === hi);
  const valHi = interpolateRecursive(
    hiBindings.length > 0 ? hiBindings : bindings,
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
