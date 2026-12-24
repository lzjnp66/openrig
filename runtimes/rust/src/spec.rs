use std::collections::BTreeMap;
use crate::json::{parse_json, JsonValue};

pub type Vec2 = [f64; 2];
pub type Color4 = [f64; 4];

pub const DEFAULT_MULTIPLY_COLOR: Color4 = [1.0, 1.0, 1.0, 1.0];
pub const DEFAULT_SCREEN_COLOR: Color4 = [0.0, 0.0, 0.0, 0.0];

#[derive(Debug, Clone)]
pub struct CanvasSize {
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone)]
pub struct AssetDef {
    pub path: String,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone)]
pub struct ParameterDef {
    pub id: String,
    pub min: f64,
    pub max: f64,
    pub default: f64,
}

#[derive(Debug, Clone)]
pub enum MeshSpec {
    Grid { cols: usize, rows: usize },
    Custom { vertices: Vec<f64>, uvs: Vec<f64>, triangles: Vec<u16> },
}

#[derive(Debug, Clone)]
pub struct ClipRef {
    pub target_ids: Vec<String>,
    pub inverted: bool,
}

#[derive(Debug, Clone)]
pub struct MeshNode {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub asset_id: String,
    pub position: Vec2,
    pub pivot: Vec2,
    pub rotation: f64,
    pub scale: Vec2,
    pub draw_order: f64,
    pub opacity: f64,
    pub visible: bool,
    pub blend_mode: String,
    pub multiply_color: Color4,
    pub screen_color: Color4,
    pub clip_to: Option<ClipRef>,
    pub mesh_spec: MeshSpec,
}

#[derive(Debug, Clone)]
pub struct RotationDeformerNode {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub position: Vec2,
    pub rotation: f64,
    pub scale: Vec2,
}

#[derive(Debug, Clone)]
pub struct WarpBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone)]
pub struct WarpDeformerNode {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub bounds: WarpBounds,
    pub cols: usize,
    pub rows: usize,
    pub interpolation: String,
    pub control_points: Vec<Vec2>,
}

#[derive(Debug, Clone)]
pub enum SceneNode {
    Mesh(MeshNode),
    RotationDeformer(RotationDeformerNode),
    WarpDeformer(WarpDeformerNode),
}

impl SceneNode {
    pub fn id(&self) -> &str {
        match self {
            SceneNode::Mesh(n) => &n.id,
            SceneNode::RotationDeformer(n) => &n.id,
            SceneNode::WarpDeformer(n) => &n.id,
        }
    }

    pub fn parent_id(&self) -> Option<&str> {
        match self {
            SceneNode::Mesh(n) => n.parent_id.as_deref(),
            SceneNode::RotationDeformer(n) => n.parent_id.as_deref(),
            SceneNode::WarpDeformer(n) => n.parent_id.as_deref(),
        }
    }
}

#[derive(Debug, Clone)]
pub enum KeyformCurve {
    Linear,
    EaseIn,
    EaseOut,
    EaseInOut,
    Step,
    CubicBezier([f64; 4]),
}

#[derive(Debug, Clone)]
pub enum KeyformValue {
    Number(f64),
    Vec2(Vec2),
    Color4(Color4),
    Vec2List(Vec<Vec2>),
}

#[derive(Debug, Clone)]
pub struct KeyformBinding {
    pub id: String,
    pub target_id: String,
    pub property: String,
    pub coords: BTreeMap<String, f64>,
    pub value: KeyformValue,
    pub curve: Option<KeyformCurve>,
}

#[derive(Debug, Clone)]
pub struct PhysicsRigDef {
    pub id: String,
    pub enabled: bool,
    pub input_param_id: String,
    pub output_param_id: String,
    pub stiffness: f64,
    pub damping: f64,
    pub gravity: f64,
    pub wind_amplitude: f64,
    pub wind_frequency: f64,
    pub scale: f64,
}

#[derive(Debug, Clone)]
pub struct GluePair {
    pub index_a: usize,
    pub index_b: usize,
    pub weight: f64,
}

#[derive(Debug, Clone)]
pub struct GlueConstraint {
    pub id: String,
    pub enabled: bool,
    pub mesh_a_id: String,
    pub mesh_b_id: String,
    pub bias: f64,
    pub strength: f64,
    pub pairs: Vec<GluePair>,
}

#[derive(Debug, Clone)]
pub struct OpenRigProject {
    pub schema_version: String,
    pub canvas: CanvasSize,
    pub assets: BTreeMap<String, AssetDef>,
    pub parameters: Vec<ParameterDef>,
    pub nodes: Vec<SceneNode>,
    pub keyforms: Vec<KeyformBinding>,
    pub physics: Vec<PhysicsRigDef>,
    pub glue: Vec<GlueConstraint>,
}

fn req_str(v: &JsonValue, k: &str) -> Result<String, String> {
    v.get(k)
        .and_then(|x| x.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| format!("Missing string field '{k}'"))
}

fn opt_str(v: &JsonValue, k: &str) -> Option<String> {
    v.get(k).and_then(|x| x.as_str()).map(|s| s.to_string())
}

fn req_f64(v: &JsonValue, k: &str) -> Result<f64, String> {
    v.get(k)
        .and_then(|x| x.as_f64())
        .ok_or_else(|| format!("Missing number field '{k}'"))
}

fn opt_f64(v: &JsonValue, k: &str, default: f64) -> f64 {
    v.get(k).and_then(|x| x.as_f64()).unwrap_or(default)
}

fn opt_bool(v: &JsonValue, k: &str, default: bool) -> bool {
    v.get(k).and_then(|x| x.as_bool()).unwrap_or(default)
}

fn parse_vec2(v: &JsonValue) -> Result<Vec2, String> {
    let a = v.as_array().ok_or("Expected Vec2 array")?;
    if a.len() != 2 {
        return Err("Expected Vec2 length 2".to_string());
    }
    Ok([
        a[0].as_f64().ok_or("Vec2[0] not number")?,
        a[1].as_f64().ok_or("Vec2[1] not number")?,
    ])
}

fn parse_color4(v: &JsonValue) -> Result<Color4, String> {
    let a = v.as_array().ok_or("Expected Color4 array")?;
    if a.len() != 4 {
        return Err("Expected Color4 length 4".to_string());
    }
    Ok([
        a[0].as_f64().ok_or("Color4[0] not number")?,
        a[1].as_f64().ok_or("Color4[1] not number")?,
        a[2].as_f64().ok_or("Color4[2] not number")?,
        a[3].as_f64().ok_or("Color4[3] not number")?,
    ])
}

fn parse_curve(v: &JsonValue) -> Result<KeyformCurve, String> {
    if let Some(s) = v.as_str() {
        return Ok(match s {
            "linear" => KeyformCurve::Linear,
            "ease_in" => KeyformCurve::EaseIn,
            "ease_out" => KeyformCurve::EaseOut,
            "ease_in_out" => KeyformCurve::EaseInOut,
            "step" => KeyformCurve::Step,
            _ => KeyformCurve::Linear,
        });
    }
    let a = v.as_array().ok_or("Invalid curve value")?;
    if a.len() != 4 {
        return Err("Bezier curve must have 4 elements".to_string());
    }
    Ok(KeyformCurve::CubicBezier([
        a[0].as_f64().ok_or("curve[0] not number")?,
        a[1].as_f64().ok_or("curve[1] not number")?,
        a[2].as_f64().ok_or("curve[2] not number")?,
        a[3].as_f64().ok_or("curve[3] not number")?,
    ]))
}

fn parse_keyform_value(property: &str, v: &JsonValue) -> Result<KeyformValue, String> {
    if let Some(n) = v.as_f64() {
        return Ok(KeyformValue::Number(n));
    }
    let arr = v.as_array().ok_or("Invalid keyform value")?;
    if property == "warp_deltas" || property == "vertex_deltas" {
        let mut pts = Vec::with_capacity(arr.len());
        for item in arr {
            pts.push(parse_vec2(item)?);
        }
        return Ok(KeyformValue::Vec2List(pts));
    }
    if property == "multiplyColor" || property == "screenColor" {
        return Ok(KeyformValue::Color4(parse_color4(v)?));
    }
    if arr.len() == 2 && arr[0].as_f64().is_some() {
        return Ok(KeyformValue::Vec2(parse_vec2(v)?));
    }
    if arr.len() == 4 && arr[0].as_f64().is_some() {
        return Ok(KeyformValue::Color4(parse_color4(v)?));
    }
    let mut pts = Vec::with_capacity(arr.len());
    for item in arr {
        pts.push(parse_vec2(item)?);
    }
    Ok(KeyformValue::Vec2List(pts))
}

impl OpenRigProject {
    pub fn from_json_str(text: &str) -> Result<Self, String> {
        let root = parse_json(text)?;
        let schema_version = req_str(&root, "schemaVersion")?;
        let meta = root.get("meta").ok_or("Missing meta")?;
        let canvas_v = meta.get("canvas").ok_or("Missing meta.canvas")?;
        let canvas = CanvasSize {
            width: req_f64(canvas_v, "width")?,
            height: req_f64(canvas_v, "height")?,
        };

        let mut assets = BTreeMap::new();
        if let Some(obj) = root.get("assets").and_then(|v| v.as_object()) {
            for (k, v) in obj {
                assets.insert(
                    k.clone(),
                    AssetDef {
                        path: req_str(v, "path")?,
                        width: req_f64(v, "width")?,
                        height: req_f64(v, "height")?,
                    },
                );
            }
        }

        let mut parameters = Vec::new();
        if let Some(arr) = root.get("parameters").and_then(|v| v.as_array()) {
            for p in arr {
                parameters.push(ParameterDef {
                    id: req_str(p, "id")?,
                    min: req_f64(p, "min")?,
                    max: req_f64(p, "max")?,
                    default: req_f64(p, "default")?,
                });
            }
        }

        let mut nodes = Vec::new();
        if let Some(arr) = root.get("nodes").and_then(|v| v.as_array()) {
            for n in arr {
                let kind = req_str(n, "type")?;
                let id = req_str(n, "id")?;
                let name = req_str(n, "name")?;
                let parent_id = opt_str(n, "parentId");
                match kind.as_str() {
                    "mesh" => {
                        let position = parse_vec2(n.get("position").ok_or("Missing position")?)?;
                        let pivot = parse_vec2(n.get("pivot").ok_or("Missing pivot")?)?;
                        let scale = n
                            .get("scale")
                            .map(parse_vec2)
                            .transpose()?
                            .unwrap_or([1.0, 1.0]);
                        let multiply_color = n
                            .get("multiplyColor")
                            .map(parse_color4)
                            .transpose()?
                            .unwrap_or(DEFAULT_MULTIPLY_COLOR);
                        let screen_color = n
                            .get("screenColor")
                            .map(parse_color4)
                            .transpose()?
                            .unwrap_or(DEFAULT_SCREEN_COLOR);
                        let clip_to = if let Some(c) = n.get("clipTo") {
                            let target_ids = c
                                .get("targetIds")
                                .and_then(|v| v.as_array())
                                .map(|a| {
                                    a.iter()
                                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                                        .collect()
                                })
                                .unwrap_or_default();
                            Some(ClipRef {
                                target_ids,
                                inverted: opt_bool(c, "inverted", false),
                            })
                        } else {
                            None
                        };
                        let ms = n.get("meshSpec").ok_or("Missing meshSpec")?;
                        let ms_kind = req_str(ms, "kind")?;
                        let mesh_spec = if ms_kind == "custom" {
                            let vertices = ms
                                .get("vertices")
                                .and_then(|v| v.as_array())
                                .ok_or("Missing custom vertices")?
                                .iter()
                                .map(|x| x.as_f64().unwrap_or(0.0))
                                .collect();
                            let uvs = ms
                                .get("uvs")
                                .and_then(|v| v.as_array())
                                .ok_or("Missing custom uvs")?
                                .iter()
                                .map(|x| x.as_f64().unwrap_or(0.0))
                                .collect();
                            let triangles = ms
                                .get("triangles")
                                .and_then(|v| v.as_array())
                                .ok_or("Missing custom triangles")?
                                .iter()
                                .map(|x| x.as_f64().unwrap_or(0.0) as u16)
                                .collect();
                            MeshSpec::Custom {
                                vertices,
                                uvs,
                                triangles,
                            }
                        } else {
                            MeshSpec::Grid {
                                cols: opt_f64(ms, "cols", 4.0) as usize,
                                rows: opt_f64(ms, "rows", 4.0) as usize,
                            }
                        };
                        nodes.push(SceneNode::Mesh(MeshNode {
                            id,
                            name,
                            parent_id,
                            asset_id: req_str(n, "assetId")?,
                            position,
                            pivot,
                            rotation: opt_f64(n, "rotation", 0.0),
                            scale,
                            draw_order: opt_f64(n, "drawOrder", 0.0),
                            opacity: opt_f64(n, "opacity", 1.0),
                            visible: opt_bool(n, "visible", true),
                            blend_mode: opt_str(n, "blendMode").unwrap_or_else(|| "normal".to_string()),
                            multiply_color,
                            screen_color,
                            clip_to,
                            mesh_spec,
                        }));
                    }
                    "rotation_deformer" => {
                        let position = parse_vec2(n.get("position").ok_or("Missing position")?)?;
                        let scale = n
                            .get("scale")
                            .map(parse_vec2)
                            .transpose()?
                            .unwrap_or([1.0, 1.0]);
                        nodes.push(SceneNode::RotationDeformer(RotationDeformerNode {
                            id,
                            name,
                            parent_id,
                            position,
                            rotation: opt_f64(n, "rotation", 0.0),
                            scale,
                        }));
                    }
                    "warp_deformer" => {
                        let b = n.get("bounds").ok_or("Missing warp bounds")?;
                        let bounds = WarpBounds {
                            x: req_f64(b, "x")?,
                            y: req_f64(b, "y")?,
                            width: req_f64(b, "width")?,
                            height: req_f64(b, "height")?,
                        };
                        let cps_arr = n
                            .get("controlPoints")
                            .and_then(|v| v.as_array())
                            .ok_or("Missing warp controlPoints")?;
                        let mut control_points = Vec::with_capacity(cps_arr.len());
                        for item in cps_arr {
                            control_points.push(parse_vec2(item)?);
                        }
                        nodes.push(SceneNode::WarpDeformer(WarpDeformerNode {
                            id,
                            name,
                            parent_id,
                            bounds,
                            cols: req_f64(n, "cols")? as usize,
                            rows: req_f64(n, "rows")? as usize,
                            interpolation: opt_str(n, "interpolation")
                                .unwrap_or_else(|| "bilinear".to_string()),
                            control_points,
                        }));
                    }
                    other => return Err(format!("Unsupported node type '{other}'")),
                }
            }
        }

        let mut keyforms = Vec::new();
        if let Some(arr) = root.get("keyforms").and_then(|v| v.as_array()) {
            for kf in arr {
                let property = req_str(kf, "property")?;
                let mut coords = BTreeMap::new();
                if let Some(co) = kf.get("coords").and_then(|v| v.as_object()) {
                    for (k, v) in co {
                        coords.insert(k.clone(), v.as_f64().unwrap_or(0.0));
                    }
                }
                let value = parse_keyform_value(&property, kf.get("value").ok_or("Missing kf value")?)?;
                let curve = kf.get("curve").map(parse_curve).transpose()?;
                keyforms.push(KeyformBinding {
                    id: req_str(kf, "id")?,
                    target_id: req_str(kf, "targetId")?,
                    property,
                    coords,
                    value,
                    curve,
                });
            }
        }

        let mut physics = Vec::new();
        if let Some(arr) = root.get("physics").and_then(|v| v.as_array()) {
            for ph in arr {
                physics.push(PhysicsRigDef {
                    id: req_str(ph, "id")?,
                    enabled: opt_bool(ph, "enabled", true),
                    input_param_id: req_str(ph, "inputParamId")?,
                    output_param_id: req_str(ph, "outputParamId")?,
                    stiffness: opt_f64(ph, "stiffness", 28.0),
                    damping: opt_f64(ph, "damping", 4.5),
                    gravity: opt_f64(ph, "gravity", 0.0),
                    wind_amplitude: opt_f64(ph, "windAmplitude", 0.2),
                    wind_frequency: opt_f64(ph, "windFrequency", 0.45),
                    scale: opt_f64(ph, "scale", 1.0),
                });
            }
        }

        let mut glue = Vec::new();
        if let Some(arr) = root.get("glue").and_then(|v| v.as_array()) {
            for g in arr {
                let mut pairs = Vec::new();
                if let Some(pa) = g.get("pairs").and_then(|v| v.as_array()) {
                    for item in pa {
                        pairs.push(GluePair {
                            index_a: req_f64(item, "indexA")? as usize,
                            index_b: req_f64(item, "indexB")? as usize,
                            weight: opt_f64(item, "weight", 1.0),
                        });
                    }
                }
                glue.push(GlueConstraint {
                    id: req_str(g, "id")?,
                    enabled: opt_bool(g, "enabled", true),
                    mesh_a_id: req_str(g, "meshAId")?,
                    mesh_b_id: req_str(g, "meshBId")?,
                    bias: opt_f64(g, "bias", 0.5),
                    strength: opt_f64(g, "strength", 1.0),
                    pairs,
                });
            }
        }

        Ok(OpenRigProject {
            schema_version,
            canvas,
            assets,
            parameters,
            nodes,
            keyforms,
            physics,
            glue,
        })
    }
}
