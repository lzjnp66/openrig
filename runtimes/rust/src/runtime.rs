use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;

use crate::deformer::{apply_deformer_chain, EvaluatedTransformStep};
use crate::interpolator::evaluate_keyforms;
use crate::physics::PhysicsEngine;
use crate::spec::{
    Color4, KeyformValue, MeshNode, MeshSpec, OpenRigProject, SceneNode, Vec2,
    DEFAULT_MULTIPLY_COLOR, DEFAULT_SCREEN_COLOR,
};

#[derive(Debug, Clone)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone)]
pub struct EvaluatedMesh {
    pub node_id: String,
    pub draw_order: f64,
    pub opacity: f64,
    pub visible: bool,
    pub multiply_color: Color4,
    pub screen_color: Color4,
    pub pivot_canvas: Vec2,
    pub bounds: Bounds,
    pub vertices: Vec<f64>,
    pub uvs: Vec<f64>,
    pub indices: Vec<u16>,
}

#[derive(Debug, Clone)]
pub struct EvaluatedFrame {
    pub width: f64,
    pub height: f64,
    pub params: HashMap<String, f64>,
    pub meshes: Vec<EvaluatedMesh>,
}

struct MeshData {
    vertices: Vec<f64>,
    uvs: Vec<f64>,
    indices: Vec<u16>,
    width: f64,
    height: f64,
}

fn clamp01(v: f64) -> f64 {
    if v <= 0.0 {
        0.0
    } else if v >= 1.0 {
        1.0
    } else {
        v
    }
}

fn build_mesh_data(node: &MeshNode, asset_w: f64, asset_h: f64) -> MeshData {
    match &node.mesh_spec {
        MeshSpec::Custom {
            vertices,
            uvs,
            triangles,
        } => MeshData {
            vertices: vertices.clone(),
            uvs: uvs.clone(),
            indices: triangles.clone(),
            width: asset_w,
            height: asset_h,
        },
        MeshSpec::Grid { cols, rows } => {
            let c_cnt = (*cols).max(1);
            let r_cnt = (*rows).max(1);
            let vx_cnt = (c_cnt + 1) * (r_cnt + 1);
            let mut vertices = Vec::with_capacity(vx_cnt * 2);
            let mut uvs = Vec::with_capacity(vx_cnt * 2);
            let mut indices = Vec::with_capacity(c_cnt * r_cnt * 6);
            for r in 0..=r_cnt {
                let v = r as f64 / r_cnt as f64;
                for c in 0..=c_cnt {
                    let u = c as f64 / c_cnt as f64;
                    vertices.push(u * asset_w);
                    vertices.push(v * asset_h);
                    uvs.push(u);
                    uvs.push(v);
                }
            }
            let stride = c_cnt + 1;
            for r in 0..r_cnt {
                for c in 0..c_cnt {
                    let a = (r * stride + c) as u16;
                    let b = a + 1;
                    let d = a + stride as u16;
                    let e = d + 1;
                    indices.push(a);
                    indices.push(b);
                    indices.push(e);
                    indices.push(a);
                    indices.push(e);
                    indices.push(d);
                }
            }
            MeshData {
                vertices,
                uvs,
                indices,
                width: asset_w,
                height: asset_h,
            }
        }
    }
}

fn compute_bounds(vertices: &[f64]) -> Bounds {
    if vertices.len() < 2 {
        return Bounds {
            x: 0.0,
            y: 0.0,
            width: 1.0,
            height: 1.0,
        };
    }
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for chunk in vertices.chunks_exact(2) {
        let wx = chunk[0];
        let wy = chunk[1];
        if wx < min_x {
            min_x = wx;
        }
        if wy < min_y {
            min_y = wy;
        }
        if wx > max_x {
            max_x = wx;
        }
        if wy > max_y {
            max_y = wy;
        }
    }
    Bounds {
        x: min_x,
        y: min_y,
        width: (max_x - min_x).max(1.0),
        height: (max_y - min_y).max(1.0),
    }
}

pub struct RigRuntime {
    project: OpenRigProject,
    physics: PhysicsEngine,
}

impl RigRuntime {
    pub fn new(project: OpenRigProject) -> Self {
        Self {
            project,
            physics: PhysicsEngine::new(),
        }
    }

    pub fn reset_physics(&mut self) {
        self.physics.reset();
    }

    pub fn step(&mut self, dt: f64, overrides: Option<&HashMap<String, f64>>) -> EvaluatedFrame {
        let safe_dt = dt.max(0.0);

        // Step 2: Parameter Assembly
        let mut params = HashMap::new();
        for p in &self.project.parameters {
            params.insert(p.id.clone(), p.default);
        }
        if let Some(ov) = overrides {
            for (k, &v) in ov {
                params.insert(k.clone(), v);
            }
        }

        // Step 3: Physics Step
        let phys_out = self.physics.step(safe_dt, &self.project.physics, &params);
        for (k, v) in phys_out {
            if !overrides.map(|ov| ov.contains_key(&k)).unwrap_or(false) {
                params.insert(k, v);
            }
        }

        // Step 4: Keyform Evaluation
        let evaluated_props = evaluate_keyforms(&self.project.keyforms, &params);

        let mut node_map: HashMap<&str, &SceneNode> = HashMap::new();
        for n in &self.project.nodes {
            node_map.insert(n.id(), n);
        }

        let mut step_map: HashMap<&str, EvaluatedTransformStep> = HashMap::new();
        for n in &self.project.nodes {
            let props = evaluated_props.get(n.id());
            match n {
                SceneNode::RotationDeformer(rd) => {
                    let d_pos = match props.and_then(|p| p.get("position")) {
                        Some(KeyformValue::Vec2(v)) => *v,
                        _ => [0.0, 0.0],
                    };
                    let d_rot = match props.and_then(|p| p.get("rotation")) {
                        Some(KeyformValue::Number(v)) => *v,
                        _ => 0.0,
                    };
                    let d_scale = match props.and_then(|p| p.get("scale")) {
                        Some(KeyformValue::Vec2(v)) => *v,
                        _ => [1.0, 1.0],
                    };
                    step_map.insert(
                        &rd.id,
                        EvaluatedTransformStep::RotationDeformer {
                            position: rd.position,
                            translation: d_pos,
                            rotation: rd.rotation + d_rot,
                            scale: [rd.scale[0] * d_scale[0], rd.scale[1] * d_scale[1]],
                        },
                    );
                }
                SceneNode::WarpDeformer(wd) => {
                    let deltas = match props.and_then(|p| p.get("warp_deltas")) {
                        Some(KeyformValue::Vec2List(v)) => Some(v),
                        _ => None,
                    };
                    let pts: Vec<Vec2> = wd
                        .control_points
                        .iter()
                        .enumerate()
                        .map(|(i, pt)| {
                            let d = deltas.and_then(|ds| ds.get(i)).copied().unwrap_or([0.0, 0.0]);
                            [pt[0] + d[0], pt[1] + d[1]]
                        })
                        .collect();
                    step_map.insert(
                        &wd.id,
                        EvaluatedTransformStep::WarpDeformer {
                            bounds: wd.bounds.clone(),
                            cols: wd.cols,
                            rows: wd.rows,
                            interpolation: wd.interpolation.clone(),
                            control_points: pts,
                        },
                    );
                }
                SceneNode::Mesh(m) => {
                    let (aw, ah) = self
                        .project
                        .assets
                        .get(&m.asset_id)
                        .map(|a| (a.width, a.height))
                        .unwrap_or((0.0, 0.0));
                    let d_pos = match props.and_then(|p| p.get("position")) {
                        Some(KeyformValue::Vec2(v)) => *v,
                        _ => [0.0, 0.0],
                    };
                    let d_rot = match props.and_then(|p| p.get("rotation")) {
                        Some(KeyformValue::Number(v)) => *v,
                        _ => 0.0,
                    };
                    let d_scale = match props.and_then(|p| p.get("scale")) {
                        Some(KeyformValue::Vec2(v)) => *v,
                        _ => [1.0, 1.0],
                    };
                    let d_op = match props.and_then(|p| p.get("opacity")) {
                        Some(KeyformValue::Number(v)) => *v,
                        _ => 1.0,
                    };
                    let d_order = match props.and_then(|p| p.get("drawOrder")) {
                        Some(KeyformValue::Number(v)) if v.is_finite() => *v,
                        _ => 0.0,
                    };
                    let vertex_deltas = match props.and_then(|p| p.get("vertex_deltas")) {
                        Some(KeyformValue::Vec2List(v)) => Some(v.clone()),
                        _ => None,
                    };
                    let kf_mul = match props.and_then(|p| p.get("multiplyColor")) {
                        Some(KeyformValue::Color4(c)) => *c,
                        _ => DEFAULT_MULTIPLY_COLOR,
                    };
                    let kf_scr = match props.and_then(|p| p.get("screenColor")) {
                        Some(KeyformValue::Color4(c)) => *c,
                        _ => DEFAULT_SCREEN_COLOR,
                    };
                    let multiply_color = [
                        clamp01(m.multiply_color[0] * kf_mul[0]),
                        clamp01(m.multiply_color[1] * kf_mul[1]),
                        clamp01(m.multiply_color[2] * kf_mul[2]),
                        clamp01(m.multiply_color[3] * kf_mul[3]),
                    ];
                    let screen_color = [
                        clamp01(m.screen_color[0] + kf_scr[0] - m.screen_color[0] * kf_scr[0]),
                        clamp01(m.screen_color[1] + kf_scr[1] - m.screen_color[1] * kf_scr[1]),
                        clamp01(m.screen_color[2] + kf_scr[2] - m.screen_color[2] * kf_scr[2]),
                        clamp01(m.screen_color[3] + kf_scr[3] - m.screen_color[3] * kf_scr[3]),
                    ];
                    step_map.insert(
                        &m.id,
                        EvaluatedTransformStep::Mesh {
                            pivot: [m.position[0] + m.pivot[0] * aw, m.position[1] + m.pivot[1] * ah],
                            translation: d_pos,
                            rotation: m.rotation + d_rot,
                            scale: [m.scale[0] * d_scale[0], m.scale[1] * d_scale[1]],
                            opacity: m.opacity * d_op,
                            draw_order: m.draw_order + d_order,
                            vertex_deltas,
                            multiply_color,
                            screen_color,
                        },
                    );
                }
            }
        }

        // Step 5: Mesh Generation & Sequential Parent-Chain Evaluation
        let mut meshes: Vec<EvaluatedMesh> = Vec::new();
        for n in &self.project.nodes {
            let SceneNode::Mesh(m) = n else { continue };
            let Some(asset) = self.project.assets.get(&m.asset_id) else {
                continue;
            };
            let mesh_data = build_mesh_data(m, asset.width, asset.height);
            let Some(EvaluatedTransformStep::Mesh {
                pivot,
                translation,
                rotation,
                scale,
                opacity,
                draw_order,
                vertex_deltas,
                multiply_color,
                screen_color,
            }) = step_map.get(m.id.as_str())
            else {
                continue;
            };

            let mut chain: Vec<&EvaluatedTransformStep> = Vec::new();
            let mut seen = HashSet::new();
            seen.insert(m.id.as_str());
            let mut cur = m.parent_id.as_deref();
            while let Some(cid) = cur {
                if !seen.insert(cid) {
                    break;
                }
                let Some(pn) = node_map.get(cid) else { break };
                if let Some(st) = step_map.get(cid) {
                    chain.push(st);
                }
                cur = pn.parent_id();
            }

            let mut opacity_mul = 1.0;
            for step in &chain {
                if let EvaluatedTransformStep::Mesh { opacity: op, .. } = step {
                    opacity_mul *= *op;
                }
            }

            let pivot_local_x = m.pivot[0] * mesh_data.width;
            let pivot_local_y = m.pivot[1] * mesh_data.height;
            let own_rad = *rotation * PI / 180.0;
            let own_cos = own_rad.cos();
            let own_sin = own_rad.sin();
            let base_x = pivot[0] + translation[0];
            let base_y = pivot[1] + translation[1];

            let mut vx_out = vec![0.0; mesh_data.vertices.len()];
            for vi in 0..(mesh_data.vertices.len() / 2) {
                let d = vertex_deltas
                    .as_ref()
                    .and_then(|vd| vd.get(vi))
                    .copied()
                    .unwrap_or([0.0, 0.0]);
                let rx = mesh_data.vertices[vi * 2] + d[0];
                let ry = mesh_data.vertices[vi * 2 + 1] + d[1];
                let lx = (rx - pivot_local_x) * scale[0];
                let ly = (ry - pivot_local_y) * scale[1];
                let mut wx = base_x + lx * own_cos - ly * own_sin;
                let mut wy = base_y + lx * own_sin + ly * own_cos;
                if !chain.is_empty() {
                    let t = apply_deformer_chain([wx, wy], &chain);
                    wx = t[0];
                    wy = t[1];
                }
                vx_out[vi * 2] = wx;
                vx_out[vi * 2 + 1] = wy;
            }

            let pivot_canvas = if chain.is_empty() {
                [base_x, base_y]
            } else {
                apply_deformer_chain([base_x, base_y], &chain)
            };
            let bounds = compute_bounds(&vx_out);

            meshes.push(EvaluatedMesh {
                node_id: m.id.clone(),
                draw_order: *draw_order,
                opacity: clamp01(*opacity * opacity_mul),
                visible: m.visible,
                multiply_color: *multiply_color,
                screen_color: *screen_color,
                pivot_canvas,
                bounds,
                vertices: vx_out,
                uvs: mesh_data.uvs,
                indices: mesh_data.indices,
            });
        }

        // Step 6: Glue Seam Constraint Pass & Stable drawOrder Sort
        if !self.project.glue.is_empty() {
            let mut idx_map: HashMap<String, usize> = HashMap::new();
            for (i, m) in meshes.iter().enumerate() {
                idx_map.insert(m.node_id.clone(), i);
            }
            let mut modified = HashSet::new();
            for g in &self.project.glue {
                if !g.enabled || g.mesh_a_id == g.mesh_b_id {
                    continue;
                }
                let (Some(&ia_mesh), Some(&ib_mesh)) =
                    (idx_map.get(&g.mesh_a_id), idx_map.get(&g.mesh_b_id))
                else {
                    continue;
                };
                if ia_mesh == ib_mesh {
                    continue;
                }
                let count_a = meshes[ia_mesh].vertices.len() / 2;
                let count_b = meshes[ib_mesh].vertices.len() / 2;
                for pair in &g.pairs {
                    if pair.index_a >= count_a || pair.index_b >= count_b {
                        continue;
                    }
                    let w = clamp01(g.strength * pair.weight);
                    if w <= 0.0 {
                        continue;
                    }
                    let vax = meshes[ia_mesh].vertices[pair.index_a * 2];
                    let vay = meshes[ia_mesh].vertices[pair.index_a * 2 + 1];
                    let vbx = meshes[ib_mesh].vertices[pair.index_b * 2];
                    let vby = meshes[ib_mesh].vertices[pair.index_b * 2 + 1];
                    let tx = vax * (1.0 - g.bias) + vbx * g.bias;
                    let ty = vay * (1.0 - g.bias) + vby * g.bias;
                    meshes[ia_mesh].vertices[pair.index_a * 2] = vax + (tx - vax) * w;
                    meshes[ia_mesh].vertices[pair.index_a * 2 + 1] = vay + (ty - vay) * w;
                    meshes[ib_mesh].vertices[pair.index_b * 2] = vbx + (tx - vbx) * w;
                    meshes[ib_mesh].vertices[pair.index_b * 2 + 1] = vby + (ty - vby) * w;
                    modified.insert(ia_mesh);
                    modified.insert(ib_mesh);
                }
            }
            for mi in modified {
                let b = compute_bounds(&meshes[mi].vertices);
                meshes[mi].bounds = b;
            }
        }

        meshes.sort_by(|a, b| a.draw_order.partial_cmp(&b.draw_order).unwrap_or(Ordering::Equal));

        EvaluatedFrame {
            width: self.project.canvas.width,
            height: self.project.canvas.height,
            params,
            meshes,
        }
    }
}
