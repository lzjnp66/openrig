use std::collections::HashMap;
use std::fs;
use std::path::Path;

use openrig_runtime::json::parse_json;
use openrig_runtime::{OpenRigProject, RigRuntime};

#[test]
fn matches_standard_rig_golden_frames() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let rig_path = manifest_dir.join("../parity/fixtures/standard-rig/rig.json");
    let golden_path = manifest_dir.join("../parity/fixtures/golden_frames.json");

    let rig_text = fs::read_to_string(&rig_path).expect("read standard-rig/rig.json");
    let golden_text = fs::read_to_string(&golden_path).expect("read golden_frames.json");

    let project = OpenRigProject::from_json_str(&rig_text).expect("parse rig.json");
    let golden = parse_json(&golden_text).expect("parse golden_frames.json");
    let frames = golden
        .get("frames")
        .and_then(|v| v.as_array())
        .expect("frames array");

    let mut rt = RigRuntime::new(project);
    let mut max_vtx_err = 0.0_f64;
    let mut max_attr_err = 0.0_f64;

    for f in frames {
        let pose = f.get("pose").and_then(|v| v.as_str()).unwrap();
        let dt = f.get("dt").and_then(|v| v.as_f64()).unwrap();
        let steps = f.get("steps").and_then(|v| v.as_f64()).unwrap() as usize;
        let mut overrides = HashMap::new();
        if let Some(obj) = f.get("overrides").and_then(|v| v.as_object()) {
            for (k, v) in obj {
                overrides.insert(k.clone(), v.as_f64().unwrap());
            }
        }
        rt.reset_physics();
        let mut eval = rt.step(0.0, Some(&overrides));
        rt.reset_physics();
        for _ in 0..steps {
            eval = rt.step(dt, Some(&overrides));
        }

        let expected_meshes = f.get("meshes").and_then(|v| v.as_array()).unwrap();
        assert_eq!(eval.meshes.len(), expected_meshes.len(), "pose {pose}");

        for (i, em) in expected_meshes.iter().enumerate() {
            let am = &eval.meshes[i];
            let exp_id = em.get("nodeId").and_then(|v| v.as_str()).unwrap();
            assert_eq!(am.node_id, exp_id, "pose {pose} mesh[{i}] order");

            let exp_order = em.get("drawOrder").and_then(|v| v.as_f64()).unwrap();
            max_attr_err = max_attr_err.max((am.draw_order - exp_order).abs());

            let exp_op = em.get("opacity").and_then(|v| v.as_f64()).unwrap();
            max_attr_err = max_attr_err.max((am.opacity - exp_op).abs());

            let mc = em.get("multiplyColor").and_then(|v| v.as_array()).unwrap();
            let sc = em.get("screenColor").and_then(|v| v.as_array()).unwrap();
            for c in 0..4 {
                max_attr_err = max_attr_err.max((am.multiply_color[c] - mc[c].as_f64().unwrap()).abs());
                max_attr_err = max_attr_err.max((am.screen_color[c] - sc[c].as_f64().unwrap()).abs());
            }

            let pv = em.get("pivotCanvas").and_then(|v| v.as_array()).unwrap();
            max_vtx_err = max_vtx_err.max((am.pivot_canvas[0] - pv[0].as_f64().unwrap()).abs());
            max_vtx_err = max_vtx_err.max((am.pivot_canvas[1] - pv[1].as_f64().unwrap()).abs());

            let bounds = em.get("bounds").unwrap();
            max_vtx_err = max_vtx_err.max((am.bounds.x - bounds.get("x").unwrap().as_f64().unwrap()).abs());
            max_vtx_err = max_vtx_err.max((am.bounds.y - bounds.get("y").unwrap().as_f64().unwrap()).abs());
            max_vtx_err = max_vtx_err.max((am.bounds.width - bounds.get("width").unwrap().as_f64().unwrap()).abs());
            max_vtx_err = max_vtx_err.max((am.bounds.height - bounds.get("height").unwrap().as_f64().unwrap()).abs());

            let vs = em.get("vertices").and_then(|v| v.as_array()).unwrap();
            assert_eq!(am.vertices.len(), vs.len(), "pose {pose} mesh {exp_id}");
            for (vi, ev) in vs.iter().enumerate() {
                max_vtx_err = max_vtx_err.max((am.vertices[vi] - ev.as_f64().unwrap()).abs());
            }
        }
    }

    assert!(
        max_vtx_err < 1e-3,
        "max vertex error exceeded 1e-3 px: {max_vtx_err:.6e}"
    );
    assert!(
        max_attr_err < 1e-4,
        "max attr error exceeded 1e-4: {max_attr_err:.6e}"
    );
}
