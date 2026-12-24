use std::collections::HashMap;
use std::env;
use std::fs;
use std::process;

use openrig_runtime::json::parse_json;
use openrig_runtime::{OpenRigProject, RigRuntime};

fn run_parity(rig_path: &str, golden_path: &str) -> Result<(usize, f64, f64), String> {
    let rig_text = fs::read_to_string(rig_path).map_err(|e| format!("Read rig failed: {e}"))?;
    let golden_text =
        fs::read_to_string(golden_path).map_err(|e| format!("Read golden failed: {e}"))?;
    let project = OpenRigProject::from_json_str(&rig_text)?;
    let golden = parse_json(&golden_text)?;
    let frames = golden
        .get("frames")
        .and_then(|v| v.as_array())
        .ok_or("Missing frames array in golden json")?;

    let mut rt = RigRuntime::new(project);
    let mut max_vtx_err = 0.0_f64;
    let mut max_attr_err = 0.0_f64;

    for f in frames {
        let pose = f.get("pose").and_then(|v| v.as_str()).unwrap_or("unknown");
        let dt = f.get("dt").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let steps = f.get("steps").and_then(|v| v.as_f64()).unwrap_or(1.0) as usize;
        let mut overrides = HashMap::new();
        if let Some(obj) = f.get("overrides").and_then(|v| v.as_object()) {
            for (k, v) in obj {
                overrides.insert(k.clone(), v.as_f64().unwrap_or(0.0));
            }
        }
        rt.reset_physics();
        let mut eval = rt.step(0.0, Some(&overrides));
        for s in 0..steps {
            eval = rt.step(dt, Some(&overrides));
            if s == 0 && steps == 1 {
                break;
            }
        }
        // Reset cleanly so single-step dt=0 poses match exactly
        rt.reset_physics();
        for _ in 0..steps {
            eval = rt.step(dt, Some(&overrides));
        }

        let expected_meshes = f
            .get("meshes")
            .and_then(|v| v.as_array())
            .ok_or("Missing expected meshes")?;
        if eval.meshes.len() != expected_meshes.len() {
            return Err(format!("Pose {pose}: mesh count mismatch"));
        }

        for (i, em) in expected_meshes.iter().enumerate() {
            let am = &eval.meshes[i];
            let exp_id = em.get("nodeId").and_then(|v| v.as_str()).unwrap_or("");
            if am.node_id != exp_id {
                return Err(format!(
                    "Pose {pose} mesh[{i}]: expected {exp_id}, got {}",
                    am.node_id
                ));
            }
            let exp_order = em.get("drawOrder").and_then(|v| v.as_f64()).unwrap_or(0.0);
            max_attr_err = max_attr_err.max((am.draw_order - exp_order).abs());
            let exp_op = em.get("opacity").and_then(|v| v.as_f64()).unwrap_or(1.0);
            max_attr_err = max_attr_err.max((am.opacity - exp_op).abs());

            if let Some(mc) = em.get("multiplyColor").and_then(|v| v.as_array()) {
                for c in 0..4 {
                    max_attr_err = max_attr_err
                        .max((am.multiply_color[c] - mc[c].as_f64().unwrap_or(0.0)).abs());
                }
            }
            if let Some(sc) = em.get("screenColor").and_then(|v| v.as_array()) {
                for c in 0..4 {
                    max_attr_err = max_attr_err
                        .max((am.screen_color[c] - sc[c].as_f64().unwrap_or(0.0)).abs());
                }
            }
            if let Some(pv) = em.get("pivotCanvas").and_then(|v| v.as_array()) {
                max_vtx_err = max_vtx_err
                    .max((am.pivot_canvas[0] - pv[0].as_f64().unwrap_or(0.0)).abs());
                max_vtx_err = max_vtx_err
                    .max((am.pivot_canvas[1] - pv[1].as_f64().unwrap_or(0.0)).abs());
            }
            if let Some(vs) = em.get("vertices").and_then(|v| v.as_array()) {
                if am.vertices.len() != vs.len() {
                    return Err(format!("Pose {pose} mesh {exp_id}: vertex length mismatch"));
                }
                for (vi, ev) in vs.iter().enumerate() {
                    let err = (am.vertices[vi] - ev.as_f64().unwrap_or(0.0)).abs();
                    if err > max_vtx_err {
                        max_vtx_err = err;
                    }
                }
            }
        }
    }

    if max_vtx_err >= 1e-3 || max_attr_err >= 1e-4 {
        return Err(format!(
            "Parity tolerance exceeded: maxVertexErr={max_vtx_err:.6e}, maxAttrErr={max_attr_err:.6e}"
        ));
    }
    Ok((frames.len(), max_vtx_err, max_attr_err))
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() != 3 {
        eprintln!("Usage: openrig_parity <rig.json> <golden_frames.json>");
        process::exit(1);
    }
    match run_parity(&args[1], &args[2]) {
        Ok((poses, ve, ae)) => {
            println!("PARITY OK poses={poses} maxVertexErr={ve:.6e} maxAttrErr={ae:.6e}");
        }
        Err(e) => {
            eprintln!("PARITY FAILED: {e}");
            process::exit(1);
        }
    }
}
