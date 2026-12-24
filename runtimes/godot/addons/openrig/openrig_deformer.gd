class_name OpenRigDeformer
extends RefCounted

static func _catmull_rom_1d(p0: float, p1: float, p2: float, p3: float, t: float) -> float:
	var t2: float = t * t
	var t3: float = t2 * t
	var val: float = 0.5 * (
		2.0 * p1 +
		(-p0 + p2) * t +
		(2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 +
		(-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
	)
	return clampf(val, minf(p1, p2), maxf(p1, p2))

static func _sample_grid(cols: int, rows: int, pts: Array, c: int, r: int) -> Array:
	var cc: int = clampi(c, 0, cols - 1)
	var rr: int = clampi(r, 0, rows - 1)
	return pts[rr * cols + cc]

static func evaluate_warp_point(u: float, v: float, cols: int, rows: int, pts: Array, interp: String) -> Array:
	var max_c: int = cols - 1
	var max_r: int = rows - 1
	var gx: float = u * float(max_c)
	var gy: float = v * float(max_r)
	var ci: int = clampi(int(floor(gx)), 0, max_c - 1)
	var ri: int = clampi(int(floor(gy)), 0, max_r - 1)
	var tx: float = gx - float(ci)
	var ty: float = gy - float(ri)

	if interp == "bilinear" or cols < 4 or rows < 4:
		var p00: Array = _sample_grid(cols, rows, pts, ci, ri)
		var p10: Array = _sample_grid(cols, rows, pts, ci + 1, ri)
		var p01: Array = _sample_grid(cols, rows, pts, ci, ri + 1)
		var p11: Array = _sample_grid(cols, rows, pts, ci + 1, ri + 1)
		var top_x: float = float(p00[0]) + (float(p10[0]) - float(p00[0])) * tx
		var top_y: float = float(p00[1]) + (float(p10[1]) - float(p00[1])) * tx
		var bot_x: float = float(p01[0]) + (float(p11[0]) - float(p01[0])) * tx
		var bot_y: float = float(p01[1]) + (float(p11[1]) - float(p01[1])) * tx
		return [top_x + (bot_x - top_x) * ty, top_y + (bot_y - top_y) * ty]

	var cx: float = clampf(tx, 0.0, 1.0)
	var cy: float = clampf(ty, 0.0, 1.0)
	var rx: Array = [0.0, 0.0, 0.0, 0.0]
	var ry: Array = [0.0, 0.0, 0.0, 0.0]
	for m in range(-1, 3):
		var p0: Array = _sample_grid(cols, rows, pts, ci - 1, ri + m)
		var p1: Array = _sample_grid(cols, rows, pts, ci, ri + m)
		var p2: Array = _sample_grid(cols, rows, pts, ci + 1, ri + m)
		var p3: Array = _sample_grid(cols, rows, pts, ci + 2, ri + m)
		rx[m + 1] = _catmull_rom_1d(float(p0[0]), float(p1[0]), float(p2[0]), float(p3[0]), cx)
		ry[m + 1] = _catmull_rom_1d(float(p0[1]), float(p1[1]), float(p2[1]), float(p3[1]), cx)

	var ox: float = _catmull_rom_1d(rx[0], rx[1], rx[2], rx[3], cy)
	var oy: float = _catmull_rom_1d(ry[0], ry[1], ry[2], ry[3], cy)
	if tx != cx or ty != cy:
		var cl: Array = evaluate_warp_point(clampf(u, 0.0, 1.0), clampf(v, 0.0, 1.0), cols, rows, pts, "bilinear")
		var rw: Array = evaluate_warp_point(u, v, cols, rows, pts, "bilinear")
		ox += float(rw[0]) - float(cl[0])
		oy += float(rw[1]) - float(cl[1])
	return [ox, oy]

static func _pivot_affine(pt: Array, pivot: Array, scale: Array, rot_deg: float, trans: Array) -> Array:
	var rad: float = deg_to_rad(rot_deg)
	var c: float = cos(rad)
	var s: float = sin(rad)
	var dx: float = (float(pt[0]) - float(pivot[0])) * float(scale[0])
	var dy: float = (float(pt[1]) - float(pivot[1])) * float(scale[1])
	return [float(pivot[0]) + dx * c - dy * s + float(trans[0]), float(pivot[1]) + dx * s + dy * c + float(trans[1])]

static func apply_chain(pt: Array, chain: Array) -> Array:
	var cur: Array = [float(pt[0]), float(pt[1])]
	for st in chain:
		var kind: String = st["type"]
		if kind == "rotation_deformer":
			cur = _pivot_affine(cur, st["position"], st["scale"], float(st["rotation"]), st["translation"])
		elif kind == "mesh":
			cur = _pivot_affine(cur, st["pivot"], st["scale"], float(st["rotation"]), st["translation"])
		else:
			var b: Dictionary = st["bounds"]
			var u: float = (float(cur[0]) - float(b["x"])) / float(b["width"])
			var v: float = (float(cur[1]) - float(b["y"])) / float(b["height"])
			cur = evaluate_warp_point(u, v, int(st["cols"]), int(st["rows"]), st["controlPoints"], str(st["interpolation"]))
	return cur
