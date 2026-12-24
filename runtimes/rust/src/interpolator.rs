use std::collections::{BTreeSet, HashMap};
use crate::spec::{KeyformBinding, KeyformCurve, KeyformValue, Vec2};

pub type EvaluatedPropertyMap = HashMap<String, HashMap<String, KeyformValue>>;

fn clamp01(v: f64) -> f64 {
    if v <= 0.0 {
        0.0
    } else if v >= 1.0 {
        1.0
    } else {
        v
    }
}

fn evaluate_cubic_bezier(t: f64, c: [f64; 4]) -> f64 {
    if t <= 0.0 {
        return 0.0;
    }
    if t >= 1.0 {
        return 1.0;
    }
    let [x1, y1, x2, y2] = c;
    if x1 == y1 && x2 == y2 {
        return t;
    }

    let cx = 3.0 * x1;
    let bx = 3.0 * (x2 - x1) - cx;
    let ax = 1.0 - cx - bx;

    let cy = 3.0 * y1;
    let by = 3.0 * (y2 - y1) - cy;
    let ay = 1.0 - cy - by;

    let sample_x = |u: f64| ((ax * u + bx) * u + cx) * u;
    let sample_y = |u: f64| ((ay * u + by) * u + cy) * u;
    let sample_dx = |u: f64| (3.0 * ax * u + 2.0 * bx) * u + cx;

    let mut lo = 0.0;
    let mut hi = 1.0;
    let mut u = t;

    for _ in 0..8 {
        let x = sample_x(u);
        let err = x - t;
        if err.abs() < 1e-7 {
            return sample_y(u);
        }
        if err < 0.0 {
            lo = u;
        } else {
            hi = u;
        }
        let dx = sample_dx(u);
        if dx.abs() < 1e-6 {
            u = (lo + hi) * 0.5;
        } else {
            let next = u - err / dx;
            u = if next > lo && next < hi {
                next
            } else {
                (lo + hi) * 0.5
            };
        }
    }

    for _ in 0..24 {
        let x = sample_x(u);
        let err = x - t;
        if err.abs() < 1e-7 {
            break;
        }
        if err < 0.0 {
            lo = u;
        } else {
            hi = u;
        }
        u = (lo + hi) * 0.5;
    }

    sample_y(u)
}

pub fn evaluate_curve(t: f64, curve: Option<&KeyformCurve>) -> f64 {
    match curve {
        None | Some(KeyformCurve::Linear) => t,
        Some(KeyformCurve::Step) => {
            if t >= 1.0 {
                1.0
            } else {
                0.0
            }
        }
        Some(KeyformCurve::EaseIn) => evaluate_cubic_bezier(t, [0.42, 0.0, 1.0, 1.0]),
        Some(KeyformCurve::EaseOut) => evaluate_cubic_bezier(t, [0.0, 0.0, 0.58, 1.0]),
        Some(KeyformCurve::EaseInOut) => evaluate_cubic_bezier(t, [0.42, 0.0, 0.58, 1.0]),
        Some(KeyformCurve::CubicBezier(c)) => evaluate_cubic_bezier(t, *c),
    }
}

fn lerp_value(a: &KeyformValue, b: &KeyformValue, t: f64) -> KeyformValue {
    match (a, b) {
        (KeyformValue::Number(x), KeyformValue::Number(y)) => KeyformValue::Number(x + (y - x) * t),
        (KeyformValue::Vec2(x), KeyformValue::Vec2(y)) => {
            KeyformValue::Vec2([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t])
        }
        (KeyformValue::Color4(x), KeyformValue::Color4(y)) => KeyformValue::Color4([
            x[0] + (y[0] - x[0]) * t,
            x[1] + (y[1] - x[1]) * t,
            x[2] + (y[2] - x[2]) * t,
            x[3] + (y[3] - x[3]) * t,
        ]),
        (KeyformValue::Vec2List(x), KeyformValue::Vec2List(y)) => {
            let len = x.len().min(y.len());
            let mut out = Vec::with_capacity(len);
            for i in 0..len {
                out.push([
                    x[i][0] + (y[i][0] - x[i][0]) * t,
                    x[i][1] + (y[i][1] - x[i][1]) * t,
                ]);
            }
            KeyformValue::Vec2List(out)
        }
        _ => {
            if t < 0.5 {
                a.clone()
            } else {
                b.clone()
            }
        }
    }
}

fn find_bracketing_keys(sorted: &[f64], target: f64) -> (f64, f64, f64) {
    if sorted.len() == 1 || target <= sorted[0] {
        return (sorted[0], sorted[0], 0.0);
    }
    let last = sorted[sorted.len() - 1];
    if target >= last {
        return (last, last, 0.0);
    }
    for i in 0..sorted.len() - 1 {
        let lo = sorted[i];
        let hi = sorted[i + 1];
        if target >= lo && target <= hi {
            let span = hi - lo;
            return (lo, hi, if span == 0.0 { 0.0 } else { (target - lo) / span });
        }
    }
    (last, last, 0.0)
}

fn select_axis_bindings<'a>(
    bindings: &[&'a KeyformBinding],
    axis: &str,
    target_coord: f64,
) -> Vec<&'a KeyformBinding> {
    let exact: Vec<&'a KeyformBinding> = bindings
        .iter()
        .copied()
        .filter(|b| b.coords.get(axis).copied() == Some(target_coord))
        .collect();
    if !exact.is_empty() {
        return exact;
    }

    let mut best_coord: Option<f64> = None;
    let mut best_dist = f64::INFINITY;
    for b in bindings {
        if let Some(&coord) = b.coords.get(axis) {
            let dist = (coord - target_coord).abs();
            if dist < best_dist {
                best_dist = dist;
                best_coord = Some(coord);
            }
        }
    }
    match best_coord {
        Some(bc) => bindings
            .iter()
            .copied()
            .filter(|b| b.coords.get(axis).copied() == Some(bc))
            .collect(),
        None => bindings.to_vec(),
    }
}

fn pick_closest_curve<'a>(
    bindings: &[&'a KeyformBinding],
    axes: &[String],
    start_axis_index: usize,
    params: &HashMap<String, f64>,
) -> Option<&'a KeyformCurve> {
    let mut best_curve: Option<&'a KeyformCurve> = None;
    let mut best_dist_sq = f64::INFINITY;
    for b in bindings {
        let Some(ref curve) = b.curve else { continue };
        if start_axis_index >= axes.len() {
            return Some(curve);
        }
        let mut dist_sq = 0.0;
        for ax in &axes[start_axis_index..] {
            let diff = b.coords.get(ax).copied().unwrap_or(0.0)
                - params.get(ax).copied().unwrap_or(0.0);
            dist_sq += diff * diff;
        }
        if dist_sq < best_dist_sq {
            best_dist_sq = dist_sq;
            best_curve = Some(curve);
        }
    }
    best_curve
}

fn interpolate_recursive(
    bindings: &[&KeyformBinding],
    axes: &[String],
    axis_index: usize,
    params: &HashMap<String, f64>,
) -> KeyformValue {
    if bindings.len() == 1 {
        return bindings[0].value.clone();
    }
    if axis_index >= axes.len() {
        return bindings[bindings.len() - 1].value.clone();
    }

    let axis = &axes[axis_index];
    let mut unique: Vec<f64> = Vec::new();
    for b in bindings {
        if let Some(&v) = b.coords.get(axis) {
            if !unique.iter().any(|&x| x == v) {
                unique.push(v);
            }
        }
    }
    if unique.len() <= 1 {
        return interpolate_recursive(bindings, axes, axis_index + 1, params);
    }

    unique.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let current = params.get(axis).copied().unwrap_or(0.0);
    let (lo, hi, t) = find_bracketing_keys(&unique, current);

    let lo_bindings = select_axis_bindings(bindings, axis, lo);
    let val_lo = interpolate_recursive(&lo_bindings, axes, axis_index + 1, params);
    if lo == hi || t == 0.0 {
        return val_lo;
    }

    let hi_bindings = select_axis_bindings(bindings, axis, hi);
    let val_hi = interpolate_recursive(&hi_bindings, axes, axis_index + 1, params);
    let is_last_segment = hi == unique[unique.len() - 1];
    let seg_curve = pick_closest_curve(&lo_bindings, axes, axis_index + 1, params).or_else(|| {
        if is_last_segment {
            pick_closest_curve(&hi_bindings, axes, axis_index + 1, params)
        } else {
            None
        }
    });
    let eased_t = evaluate_curve(t, seg_curve);
    if eased_t == 0.0 {
        return val_lo;
    }
    if eased_t == 1.0 {
        return val_hi;
    }
    lerp_value(&val_lo, &val_hi, eased_t)
}

fn combine_property_values(property: &str, a: KeyformValue, b: KeyformValue) -> KeyformValue {
    match (property, &a, &b) {
        ("scale", KeyformValue::Vec2(x), KeyformValue::Vec2(y)) => {
            KeyformValue::Vec2([x[0] * y[0], x[1] * y[1]])
        }
        ("multiplyColor", KeyformValue::Color4(x), KeyformValue::Color4(y)) => {
            KeyformValue::Color4([x[0] * y[0], x[1] * y[1], x[2] * y[2], x[3] * y[3]])
        }
        ("screenColor", KeyformValue::Color4(x), KeyformValue::Color4(y)) => {
            KeyformValue::Color4([
                clamp01(x[0] + y[0] - x[0] * y[0]),
                clamp01(x[1] + y[1] - x[1] * y[1]),
                clamp01(x[2] + y[2] - x[2] * y[2]),
                clamp01(x[3] + y[3] - x[3] * y[3]),
            ])
        }
        ("opacity", KeyformValue::Number(x), KeyformValue::Number(y)) => {
            KeyformValue::Number(x * y)
        }
        ("rotation" | "drawOrder", KeyformValue::Number(x), KeyformValue::Number(y)) => {
            KeyformValue::Number(x + y)
        }
        ("position", KeyformValue::Vec2(x), KeyformValue::Vec2(y)) => {
            KeyformValue::Vec2([x[0] + y[0], x[1] + y[1]])
        }
        ("warp_deltas" | "vertex_deltas", KeyformValue::Vec2List(x), KeyformValue::Vec2List(y)) => {
            let len = x.len().max(y.len());
            let mut out: Vec<Vec2> = Vec::with_capacity(len);
            for i in 0..len {
                let pa = x.get(i).copied().unwrap_or([0.0, 0.0]);
                let pb = y.get(i).copied().unwrap_or([0.0, 0.0]);
                out.push([pa[0] + pb[0], pa[1] + pb[1]]);
            }
            KeyformValue::Vec2List(out)
        }
        _ => b,
    }
}

pub fn evaluate_keyforms(
    keyforms: &[KeyformBinding],
    params: &HashMap<String, f64>,
) -> EvaluatedPropertyMap {
    struct Group<'a> {
        target_id: String,
        property: String,
        axes: Vec<String>,
        list: Vec<&'a KeyformBinding>,
    }

    let mut groups: Vec<Group<'_>> = Vec::new();
    let mut index_map: HashMap<String, usize> = HashMap::new();

    for kf in keyforms {
        let mut axes_set = BTreeSet::new();
        for k in kf.coords.keys() {
            axes_set.insert(k.clone());
        }
        let axes: Vec<String> = axes_set.into_iter().collect();
        let sig = format!("{}\0{}\0{}", kf.target_id, kf.property, axes.join(","));
        if let Some(&idx) = index_map.get(&sig) {
            groups[idx].list.push(kf);
        } else {
            let idx = groups.len();
            index_map.insert(sig, idx);
            groups.push(Group {
                target_id: kf.target_id.clone(),
                property: kf.property.clone(),
                axes,
                list: vec![kf],
            });
        }
    }

    let mut result: EvaluatedPropertyMap = HashMap::new();
    for g in groups {
        let val = interpolate_recursive(&g.list, &g.axes, 0, params);
        let prop_map = result.entry(g.target_id).or_default();
        if let Some(prev) = prop_map.remove(&g.property) {
            prop_map.insert(g.property.clone(), combine_property_values(&g.property, prev, val));
        } else {
            prop_map.insert(g.property, val);
        }
    }
    result
}
