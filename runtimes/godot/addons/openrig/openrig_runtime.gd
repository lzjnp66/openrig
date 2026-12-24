class_name OpenRigRuntime
extends RefCounted

const PhysicsScript = preload("openrig_physics.gd")
const InterpScript = preload("openrig_interpolator.gd")
const DeformerScript = preload("openrig_deformer.gd")

var project: Dictionary
var _physics = PhysicsScript.new()

func _init(proj: Dictionary) -> void:
	project = proj

func reset_physics() -> void:
	_physics.reset()

static func _build_mesh_data(node: Dictionary, aw: float, ah: float) -> Dictionary:
	var ms: Dictionary = node["meshSpec"]
	if str(ms["kind"]) == "custom":
		return {"vertices": ms["vertices"].duplicate(), "uvs": ms["uvs"].duplicate(), "indices": ms["triangles"].duplicate(), "width": aw, "height": ah}
	var cols: int = maxi(1, int(ms.get("cols", 4)))
	var rows: int = maxi(1, int(ms.get("rows", 4)))
	var verts: Array = []
	var uvs: Array = []
	var indices: Array = []
	for r in range(rows + 1):
		var v: float = float(r) / float(rows)
		for c in range(cols + 1):
			var u: float = float(c) / float(cols)
			verts.append(u * aw)
			verts.append(v * ah)
			uvs.append(u)
			uvs.append(v)
	var stride: int = cols + 1
	for r in range(rows):
		for c in range(cols):
			var a: int = r * stride + c
			var b: int = a + 1
			var d: int = a + stride
			var e: int = d + 1
			indices.append_array([a, b, e, a, e, d])
	return {"vertices": verts, "uvs": uvs, "indices": indices, "width": aw, "height": ah}

static func _compute_bounds(verts: Array) -> Dictionary:
	if verts.size() < 2:
		return {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0}
	var min_x: float = INF
	var min_y: float = INF
	var max_x: float = -INF
	var max_y: float = -INF
	for i in range(0, verts.size(), 2):
		var wx: float = float(verts[i])
		var wy: float = float(verts[i + 1])
		min_x = minf(min_x, wx)
		min_y = minf(min_y, wy)
		max_x = maxf(max_x, wx)
		max_y = maxf(max_y, wy)
	return {"x": min_x, "y": min_y, "width": maxf(1.0, max_x - min_x), "height": maxf(1.0, max_y - min_y)}

func step(dt: float, overrides: Dictionary = {}) -> Dictionary:
	# Step 2: Parameter Assembly
	var params: Dictionary = {}
	for p in project.get("parameters", []):
		params[p["id"]] = float(p["default"])
	for k in overrides.keys():
		params[k] = float(overrides[k])

	# Step 3: Physics Step
	var phys_out: Dictionary = _physics.step(maxf(0.0, dt), project.get("physics", []), params)
	for pk in phys_out.keys():
		if not overrides.has(pk):
			params[pk] = float(phys_out[pk])

	# Step 4: Keyform Evaluation
	var eval_props: Dictionary = InterpScript.evaluate_keyforms(project.get("keyforms", []), params)
	var nodes: Array = project.get("nodes", [])
	var assets: Dictionary = project.get("assets", {})
	var node_map: Dictionary = {}
	var step_map: Dictionary = {}

	for n in nodes:
		node_map[n["id"]] = n
		var props: Dictionary = eval_props.get(n["id"], {})
		var ntype: String = n["type"]
		if ntype == "rotation_deformer":
			var d_pos: Array = props.get("position", [0.0, 0.0])
			var d_rot: float = float(props.get("rotation", 0.0))
			var d_sc: Array = props.get("scale", [1.0, 1.0])
			var base_sc: Array = n.get("scale", [1.0, 1.0])
			step_map[n["id"]] = {
				"type": "rotation_deformer",
				"position": n["position"],
				"translation": d_pos,
				"rotation": float(n.get("rotation", 0.0)) + d_rot,
				"scale": [float(base_sc[0]) * float(d_sc[0]), float(base_sc[1]) * float(d_sc[1])],
			}
		elif ntype == "warp_deformer":
			var deltas = props.get("warp_deltas", null)
			var pts: Array = []
			var rest_pts: Array = n["controlPoints"]
			for i in range(rest_pts.size()):
				var d: Array = deltas[i] if (deltas is Array and i < deltas.size()) else [0.0, 0.0]
				pts.append([float(rest_pts[i][0]) + float(d[0]), float(rest_pts[i][1]) + float(d[1])])
			step_map[n["id"]] = {
				"type": "warp_deformer",
				"bounds": n["bounds"],
				"cols": int(n["cols"]),
				"rows": int(n["rows"]),
				"interpolation": str(n.get("interpolation", "bilinear")),
				"controlPoints": pts,
			}
		else:
			var asset: Dictionary = assets.get(n["assetId"], {"width": 0.0, "height": 0.0})
			var aw: float = float(asset["width"])
			var ah: float = float(asset["height"])
			var d_pos: Array = props.get("position", [0.0, 0.0])
			var d_rot: float = float(props.get("rotation", 0.0))
			var d_sc: Array = props.get("scale", [1.0, 1.0])
			var d_op: float = float(props.get("opacity", 1.0))
			var d_order: float = float(props.get("drawOrder", 0.0))
			var base_sc: Array = n.get("scale", [1.0, 1.0])
			var base_mul: Array = n.get("multiplyColor", [1.0, 1.0, 1.0, 1.0])
			var kf_mul: Array = props.get("multiplyColor", [1.0, 1.0, 1.0, 1.0])
			var base_scr: Array = n.get("screenColor", [0.0, 0.0, 0.0, 0.0])
			var kf_scr: Array = props.get("screenColor", [0.0, 0.0, 0.0, 0.0])
			var mul: Array = [
				clampf(float(base_mul[0]) * float(kf_mul[0]), 0.0, 1.0),
				clampf(float(base_mul[1]) * float(kf_mul[1]), 0.0, 1.0),
				clampf(float(base_mul[2]) * float(kf_mul[2]), 0.0, 1.0),
				clampf(float(base_mul[3]) * float(kf_mul[3]), 0.0, 1.0),
			]
			var scr: Array = [
				clampf(float(base_scr[0]) + float(kf_scr[0]) - float(base_scr[0]) * float(kf_scr[0]), 0.0, 1.0),
				clampf(float(base_scr[1]) + float(kf_scr[1]) - float(base_scr[1]) * float(kf_scr[1]), 0.0, 1.0),
				clampf(float(base_scr[2]) + float(kf_scr[2]) - float(base_scr[2]) * float(kf_scr[2]), 0.0, 1.0),
				clampf(float(base_scr[3]) + float(kf_scr[3]) - float(base_scr[3]) * float(kf_scr[3]), 0.0, 1.0),
			]
			step_map[n["id"]] = {
				"type": "mesh",
				"pivot": [float(n["position"][0]) + float(n["pivot"][0]) * aw, float(n["position"][1]) + float(n["pivot"][1]) * ah],
				"translation": d_pos,
				"rotation": float(n.get("rotation", 0.0)) + d_rot,
				"scale": [float(base_sc[0]) * float(d_sc[0]), float(base_sc[1]) * float(d_sc[1])],
				"opacity": float(n.get("opacity", 1.0)) * d_op,
				"drawOrder": float(n.get("drawOrder", 0.0)) + d_order,
				"vertex_deltas": props.get("vertex_deltas", null),
				"multiplyColor": mul,
				"screenColor": scr,
			}

	# Step 5: Mesh Generation & Sequential Parent-Chain Evaluation
	var meshes: Array = []
	for n in nodes:
		if str(n["type"]) != "mesh":
			continue
		if not assets.has(n["assetId"]):
			continue
		var asset: Dictionary = assets[n["assetId"]]
		var md: Dictionary = _build_mesh_data(n, float(asset["width"]), float(asset["height"]))
		var own: Dictionary = step_map[n["id"]]

		var chain: Array = []
		var seen: Dictionary = {n["id"]: true}
		var cur = n.get("parentId", null)
		while cur != null and not seen.has(cur):
			seen[cur] = true
			if not node_map.has(cur):
				break
			chain.append(step_map[cur])
			cur = node_map[cur].get("parentId", null)

		var op_mul: float = 1.0
		for st in chain:
			if str(st["type"]) == "mesh":
				op_mul *= float(st["opacity"])

		var pivot_lx: float = float(n["pivot"][0]) * float(md["width"])
		var pivot_ly: float = float(n["pivot"][1]) * float(md["height"])
		var own_rad: float = deg_to_rad(float(own["rotation"]))
		var own_cos: float = cos(own_rad)
		var own_sin: float = sin(own_rad)
		var base_x: float = float(own["pivot"][0]) + float(own["translation"][0])
		var base_y: float = float(own["pivot"][1]) + float(own["translation"][1])
		var vds = own["vertex_deltas"]
		var src_v: Array = md["vertices"]
		var vx_out: Array = []
		var vi: int = 0
		for i in range(0, src_v.size(), 2):
			var d: Array = vds[vi] if (vds is Array and vi < vds.size()) else [0.0, 0.0]
			var rx: float = float(src_v[i]) + float(d[0])
			var ry: float = float(src_v[i + 1]) + float(d[1])
			var lx: float = (rx - pivot_lx) * float(own["scale"][0])
			var ly: float = (ry - pivot_ly) * float(own["scale"][1])
			var wx: float = base_x + lx * own_cos - ly * own_sin
			var wy: float = base_y + lx * own_sin + ly * own_cos
			if not chain.is_empty():
				var tr: Array = DeformerScript.apply_chain([wx, wy], chain)
				wx = float(tr[0])
				wy = float(tr[1])
			vx_out.append(wx)
			vx_out.append(wy)
			vi += 1

		var pivot_canvas: Array = DeformerScript.apply_chain([base_x, base_y], chain) if not chain.is_empty() else [base_x, base_y]
		meshes.append({
			"nodeId": n["id"],
			"drawOrder": float(own["drawOrder"]),
			"opacity": clampf(float(own["opacity"]) * op_mul, 0.0, 1.0),
			"visible": bool(n.get("visible", true)),
			"blendMode": str(n.get("blendMode", "normal")),
			"multiplyColor": own["multiplyColor"],
			"screenColor": own["screenColor"],
			"pivotCanvas": pivot_canvas,
			"bounds": _compute_bounds(vx_out),
			"vertices": vx_out,
			"uvs": md["uvs"],
			"indices": md["indices"],
		})

	# Step 6: Glue Seam Constraint Pass & Stable drawOrder Sort
	var glue_list: Array = project.get("glue", [])
	if not glue_list.is_empty():
		var mesh_map: Dictionary = {}
		for m in meshes:
			mesh_map[m["nodeId"]] = m
		var modified: Dictionary = {}
		for g in glue_list:
			if not bool(g.get("enabled", true)):
				continue
			if g["meshAId"] == g["meshBId"]:
				continue
			if not mesh_map.has(g["meshAId"]) or not mesh_map.has(g["meshBId"]):
				continue
			var ma: Dictionary = mesh_map[g["meshAId"]]
			var mb: Dictionary = mesh_map[g["meshBId"]]
			var va: Array = ma["vertices"]
			var vb: Array = mb["vertices"]
			var bias: float = float(g.get("bias", 0.5))
			var strength: float = float(g.get("strength", 1.0))
			for pair in g.get("pairs", []):
				var ia: int = int(pair["indexA"]) * 2
				var ib: int = int(pair["indexB"]) * 2
				if ia < 0 or ib < 0 or ia + 1 >= va.size() or ib + 1 >= vb.size():
					continue
				var w: float = clampf(strength * float(pair.get("weight", 1.0)), 0.0, 1.0)
				if w <= 0.0:
					continue
				var vax: float = float(va[ia])
				var vay: float = float(va[ia + 1])
				var vbx: float = float(vb[ib])
				var vby: float = float(vb[ib + 1])
				var tx: float = vax * (1.0 - bias) + vbx * bias
				var ty: float = vay * (1.0 - bias) + vby * bias
				va[ia] = vax + (tx - vax) * w
				va[ia + 1] = vay + (ty - vay) * w
				vb[ib] = vbx + (tx - vbx) * w
				vb[ib + 1] = vby + (ty - vby) * w
				modified[ma["nodeId"]] = ma
				modified[mb["nodeId"]] = mb
		for mid in modified.keys():
			var mm: Dictionary = modified[mid]
			mm["bounds"] = _compute_bounds(mm["vertices"])

	meshes.sort_custom(func(a, b): return float(a["drawOrder"]) < float(b["drawOrder"]))
	var canvas: Dictionary = project["meta"]["canvas"]
	return {"width": float(canvas["width"]), "height": float(canvas["height"]), "params": params, "meshes": meshes}
