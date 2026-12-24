extends SceneTree

const RuntimeScript = preload("res://addons/openrig/openrig_runtime.gd")

func _init() -> void:
	var rig_path: String = "res://../parity/fixtures/standard-rig/rig.json"
	var golden_path: String = "res://../parity/fixtures/golden_frames.json"
	var proj = JSON.parse_string(FileAccess.get_file_as_string(rig_path))
	var golden = JSON.parse_string(FileAccess.get_file_as_string(golden_path))
	var rt = RuntimeScript.new(proj)

	var max_vtx_err: float = 0.0
	var max_attr_err: float = 0.0
	for f in golden["frames"]:
		rt.reset_physics()
		var steps: int = int(f["steps"])
		var dt: float = float(f["dt"])
		var overrides: Dictionary = f["overrides"]
		var eval: Dictionary = {}
		for _s in range(steps):
			eval = rt.step(dt, overrides)
		var em_list: Array = f["meshes"]
		for i in range(em_list.size()):
			var em: Dictionary = em_list[i]
			var am: Dictionary = eval["meshes"][i]
			if str(am["nodeId"]) != str(em["nodeId"]):
				push_error("PARITY FAILED: nodeId mismatch on pose " + str(f["pose"]))
				quit(1)
				return
			max_attr_err = maxf(max_attr_err, absf(float(am["drawOrder"]) - float(em["drawOrder"])))
			max_attr_err = maxf(max_attr_err, absf(float(am["opacity"]) - float(em["opacity"])))
			for c in range(4):
				max_attr_err = maxf(max_attr_err, absf(float(am["multiplyColor"][c]) - float(em["multiplyColor"][c])))
				max_attr_err = maxf(max_attr_err, absf(float(am["screenColor"][c]) - float(em["screenColor"][c])))
			var av: Array = am["vertices"]
			var ev: Array = em["vertices"]
			for vi in range(ev.size()):
				max_vtx_err = maxf(max_vtx_err, absf(float(av[vi]) - float(ev[vi])))

	if max_vtx_err >= 1e-3 or max_attr_err >= 1e-4:
		push_error("PARITY FAILED: maxVertexErr=%s maxAttrErr=%s" % [max_vtx_err, max_attr_err])
		quit(1)
		return
	print("PARITY OK poses=%d maxVertexErr=%.6e maxAttrErr=%.6e" % [golden["frames"].size(), max_vtx_err, max_attr_err])
	quit(0)
