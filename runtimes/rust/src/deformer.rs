use std::f64::consts::PI;
use crate::spec::{Vec2, WarpBounds};

pub enum EvaluatedTransformStep {
    RotationDeformer {
        position: Vec2,
        translation: Vec2,
        rotation: f64,
        scale: Vec2,
    },
    WarpDeformer {
        bounds: WarpBounds,
        cols: usize,
        rows: usize,
        interpolation: String,
        control_points: Vec<Vec2>,
    },
    Mesh {
        pivot: Vec2,
        translation: Vec2,
        rotation: f64,
        scale: Vec2,
        opacity: f64,
        draw_order: f64,
        vertex_deltas: Option<Vec<Vec2>>,
        multiply_color: [f64; 4],
        screen_color: [f64; 4],
    },
}

fn catmull_rom_1d(p0: f64, p1: f64, p2: f64, p3: f64, t: f64) -> f64 {
    let t2 = t * t;
    let t3 = t2 * t;
    let val = 0.5
        * (2.0 * p1
            + (-p0 + p2) * t
            + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
            + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3);
    let lo = p1.min(p2);
    let hi = p1.max(p2);
    val.max(lo).min(hi)
}

fn sample_grid(cols: usize, rows: usize, pts: &[Vec2], c: isize, r: isize) -> Vec2 {
    let cc = c.max(0).min(cols as isize - 1) as usize;
    let rr = r.max(0).min(rows as isize - 1) as usize;
    pts[rr * cols + cc]
}

pub fn evaluate_warp_point(
    u: f64,
    v: f64,
    cols: usize,
    rows: usize,
    control_points: &[Vec2],
    interpolation: &str,
) -> Vec2 {
    let max_c = cols - 1;
    let max_r = rows - 1;
    let gx = u * max_c as f64;
    let gy = v * max_r as f64;

    let ci = (gx.floor() as isize).max(0).min(max_c as isize - 1);
    let ri = (gy.floor() as isize).max(0).min(max_r as isize - 1);
    let tx = gx - ci as f64;
    let ty = gy - ri as f64;

    if interpolation == "bilinear" || cols < 4 || rows < 4 {
        let p00 = sample_grid(cols, rows, control_points, ci, ri);
        let p10 = sample_grid(cols, rows, control_points, ci + 1, ri);
        let p01 = sample_grid(cols, rows, control_points, ci, ri + 1);
        let p11 = sample_grid(cols, rows, control_points, ci + 1, ri + 1);

        let top_x = p00[0] + (p10[0] - p00[0]) * tx;
        let top_y = p00[1] + (p10[1] - p00[1]) * tx;
        let bot_x = p01[0] + (p11[0] - p01[0]) * tx;
        let bot_y = p01[1] + (p11[1] - p01[1]) * tx;
        return [top_x + (bot_x - top_x) * ty, top_y + (bot_y - top_y) * ty];
    }

    let cx = tx.max(0.0).min(1.0);
    let cy = ty.max(0.0).min(1.0);

    let mut row_x = [0.0; 4];
    let mut row_y = [0.0; 4];
    for m in -1..=2 {
        let p0 = sample_grid(cols, rows, control_points, ci - 1, ri + m);
        let p1 = sample_grid(cols, rows, control_points, ci, ri + m);
        let p2 = sample_grid(cols, rows, control_points, ci + 1, ri + m);
        let p3 = sample_grid(cols, rows, control_points, ci + 2, ri + m);
        row_x[(m + 1) as usize] = catmull_rom_1d(p0[0], p1[0], p2[0], p3[0], cx);
        row_y[(m + 1) as usize] = catmull_rom_1d(p0[1], p1[1], p2[1], p3[1], cx);
    }

    let mut out_x = catmull_rom_1d(row_x[0], row_x[1], row_x[2], row_x[3], cy);
    let mut out_y = catmull_rom_1d(row_y[0], row_y[1], row_y[2], row_y[3], cy);

    if tx != cx || ty != cy {
        let clamped = evaluate_warp_point(
            u.max(0.0).min(1.0),
            v.max(0.0).min(1.0),
            cols,
            rows,
            control_points,
            "bilinear",
        );
        let raw = evaluate_warp_point(u, v, cols, rows, control_points, "bilinear");
        out_x += raw[0] - clamped[0];
        out_y += raw[1] - clamped[1];
    }

    [out_x, out_y]
}

fn apply_pivot_affine(
    pt: Vec2,
    pivot: Vec2,
    scale: Vec2,
    rotation_deg: f64,
    translation: Vec2,
) -> Vec2 {
    let rad = rotation_deg * PI / 180.0;
    let cos = rad.cos();
    let sin = rad.sin();
    let dx = (pt[0] - pivot[0]) * scale[0];
    let dy = (pt[1] - pivot[1]) * scale[1];
    [
        pivot[0] + dx * cos - dy * sin + translation[0],
        pivot[1] + dx * sin + dy * cos + translation[1],
    ]
}

pub fn apply_deformer_chain(pt: Vec2, chain: &[&EvaluatedTransformStep]) -> Vec2 {
    let mut cur = pt;
    for step in chain {
        cur = match step {
            EvaluatedTransformStep::RotationDeformer {
                position,
                translation,
                rotation,
                scale,
            } => apply_pivot_affine(cur, *position, *scale, *rotation, *translation),
            EvaluatedTransformStep::Mesh {
                pivot,
                translation,
                rotation,
                scale,
                ..
            } => apply_pivot_affine(cur, *pivot, *scale, *rotation, *translation),
            EvaluatedTransformStep::WarpDeformer {
                bounds,
                cols,
                rows,
                interpolation,
                control_points,
            } => {
                let u = (cur[0] - bounds.x) / bounds.width;
                let v = (cur[1] - bounds.y) / bounds.height;
                evaluate_warp_point(u, v, *cols, *rows, control_points, interpolation)
            }
        };
    }
    cur
}
