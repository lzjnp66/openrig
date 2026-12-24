class_name OpenRigPlayer2D
extends Node2D

const RuntimeScript = preload("openrig_runtime.gd")
const MeshShader = preload("openrig_mesh.gdshader")

@export var rig_json_path: String = ""
var layer_textures: Dictionary = {}
var param_overrides: Dictionary = {}

var _runtime = null
var _mesh_nodes: Dictionary = {}

func _ready() -> void:
	if not rig_json_path.is_empty():
		load_rig(rig_json_path)

func load_rig(path: String) -> void:
	var txt: String = FileAccess.get_file_as_string(path)
	var data = JSON.parse_string(txt)
	if data is Dictionary:
		_runtime = RuntimeScript.new(data)

func set_parameter(param_id: String, value: float) -> void:
	param_overrides[param_id] = value

func _process(delta: float) -> void:
	if _runtime == null:
		return
	var frame: Dictionary = _runtime.step(delta, param_overrides)
	for em in frame["meshes"]:
		var nid: String = em["nodeId"]
		if not _mesh_nodes.has(nid):
			var mi := MeshInstance2D.new()
			mi.name = nid
			var mat := ShaderMaterial.new()
			mat.shader = MeshShader
			mi.material = mat
			add_child(mi)
			_mesh_nodes[nid] = mi
		var inst: MeshInstance2D = _mesh_nodes[nid]
		inst.visible = bool(em["visible"]) and float(em["opacity"]) > 0.001
		inst.z_index = int(round(float(em["drawOrder"])))
		var mat_i: ShaderMaterial = inst.material
		var mc: Array = em["multiplyColor"]
		var sc: Array = em["screenColor"]
		mat_i.set_shader_parameter("multiply_color", Color(mc[0], mc[1], mc[2], mc[3]))
		mat_i.set_shader_parameter("screen_color", Color(sc[0], sc[1], sc[2], sc[3]))
		mat_i.set_shader_parameter("opacity", float(em["opacity"]))
		if layer_textures.has(nid):
			inst.texture = layer_textures[nid]
