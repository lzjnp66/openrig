class_name OpenRigInterpolator
extends RefCounted

static func _clamp01(v: float) -> float:
	return clampf(v, 0.0, 1.0)

static func _eval_cubic_bezier(t: float, x1: float, y1: float, x2: float, y2: float) -> float:
	if t <= 0.0:
		return 0.0
	if t >= 1.0:
		return 1.0
	if x1 == y1 and x2 == y2:
		return t
	var cx: float = 3.0 * x1
	var bx: float = 3.0 * (x2 - x1) - cx
	var ax: float = 1.0 - cx - bx
	var cy: float = 3.0 * y1
	var by: float = 3.0 * (y2 - y1) - cy
	var ay: float = 1.0 - cy - by

	var lo: float = 0.0
	var hi: float = 1.0
	var u: float = t
	for _i in range(8):
		var x: float = ((ax * u + bx) * u + cx) * u
		var err: float = x - t
		if absf(err) < 1e-7:
			return ((ay * u + by) * u + cy) * u
		if err < 0.0:
			lo = u
		else:
			hi = u
		var dx: float = (3.0 * ax * u + 2.0 * bx) * u + cx
		if absf(dx) < 1e-6:
			u = (lo + hi) * 0.5
		else:
			var nxt: float = u - err / dx
			u = nxt if (nxt > lo and nxt < hi) else (lo + hi) * 0.5
	for _j in range(24):
		var x2v: float = ((ax * u + bx) * u + cx) * u
		var err2: float = x2v - t
		if absf(err2) < 1e-7:
			break
		if err2 < 0.0:
			lo = u
		else:
			hi = u
		u = (lo + hi) * 0.5
	return ((ay * u + by) * u + cy) * u

static func evaluate_curve(t: float, curve = null) -> float:
	if curve == null:
		return t
	if curve is String:
		match curve:
			"linear":
				return t
			"step":
				return 1.0 if t >= 1.0 else 0.0
			"ease_in":
				return _eval_cubic_bezier(t, 0.42, 0.0, 1.0, 1.0)
			"ease_out":
				return _eval_cubic_bezier(t, 0.0, 0.0, 0.58, 1.0)
			"ease_in_out":
				return _eval_cubic_bezier(t, 0.42, 0.0, 0.58, 1.0)
			_:
				return t
	if curve is Array and curve.size() == 4:
		return _eval_cubic_bezier(t, float(curve[0]), float(curve[1]), float(curve[2]), float(curve[3]))
	return t

static func _clone_value(val):
	if val is Array:
		var out: Array = []
		for item in val:
			out.append(_clone_value(item))
		return out
	return val

static func _lerp_value(a, b, t: float):
	if (a is float or a is int) and (b is float or b is int):
		return float(a) + (float(b) - float(a)) * t
	if a is Array and b is Array:
		if a.size() > 0 and (a[0] is float or a[0] is int):
			var out_n: Array = []
			var cnt: int = mini(a.size(), b.size())
			for i in range(cnt):
				out_n.append(float(a[i]) + (float(b[i]) - float(a[i])) * t)
			return out_n
		var out_p: Array = []
		var lcnt: int = mini(a.size(), b.size())
		for j in range(lcnt):
			out_p.append([
				float(a[j][0]) + (float(b[j][0]) - float(a[j][0])) * t,
				float(a[j][1]) + (float(b[j][1]) - float(a[j][1])) * t,
			])
		return out_p
	return _clone_value(a if t < 0.5 else b)

static func _bracket(sorted_keys: Array, target: float) -> Array:
	if sorted_keys.size() == 1 or target <= float(sorted_keys[0]):
		return [float(sorted_keys[0]), float(sorted_keys[0]), 0.0]
	var last: float = float(sorted_keys[sorted_keys.size() - 1])
	if target >= last:
		return [last, last, 0.0]
	for i in range(sorted_keys.size() - 1):
		var lo: float = float(sorted_keys[i])
		var hi: float = float(sorted_keys[i + 1])
		if target >= lo and target <= hi:
			var span: float = hi - lo
			return [lo, hi, 0.0 if span == 0.0 else (target - lo) / span]
	return [last, last, 0.0]

static func _select_axis(bindings: Array, axis: String, target: float) -> Array:
	var exact: Array = []
	for b in bindings:
		var coords: Dictionary = b["coords"]
		if coords.has(axis) and float(coords[axis]) == target:
			exact.append(b)
	if not exact.is_empty():
		return exact
	var best_coord = null
	var best_dist: float = INF
	for b in bindings:
		var coords: Dictionary = b["coords"]
		if coords.has(axis):
			var d: float = absf(float(coords[axis]) - target)
			if d < best_dist:
				best_dist = d
				best_coord = float(coords[axis])
	if best_coord == null:
		return bindings
	var out: Array = []
	for b in bindings:
		var coords: Dictionary = b["coords"]
		if coords.has(axis) and float(coords[axis]) == float(best_coord):
			out.append(b)
	return out

static func _pick_closest_curve(bindings: Array, axes: Array, start_idx: int, params: Dictionary):
	var best_curve = null
	var best_dist_sq: float = INF
	for b in bindings:
		if not b.has("curve") or b["curve"] == null:
			continue
		if start_idx >= axes.size():
			return b["curve"]
		var d2: float = 0.0
		var coords: Dictionary = b["coords"]
		for i in range(start_idx, axes.size()):
			var ax: String = axes[i]
			var diff: float = float(coords.get(ax, 0.0)) - float(params.get(ax, 0.0))
			d2 += diff * diff
		if d2 < best_dist_sq:
			best_dist_sq = d2
			best_curve = b["curve"]
	return best_curve

static func _interp_recursive(bindings: Array, axes: Array, axis_idx: int, params: Dictionary):
	if bindings.size() == 1:
		return _clone_value(bindings[0]["value"])
	if axis_idx >= axes.size():
		return _clone_value(bindings[bindings.size() - 1]["value"])
	var axis: String = axes[axis_idx]
	var uniq: Array = []
	for b in bindings:
		var coords: Dictionary = b["coords"]
		if coords.has(axis):
			var v: float = float(coords[axis])
			if not uniq.has(v):
				uniq.append(v)
	if uniq.size() <= 1:
		return _interp_recursive(bindings, axes, axis_idx + 1, params)
	uniq.sort()
	var br: Array = _bracket(uniq, float(params.get(axis, 0.0)))
	var lo: float = br[0]
	var hi: float = br[1]
	var t: float = br[2]
	var lo_b: Array = _select_axis(bindings, axis, lo)
	var v_lo = _interp_recursive(lo_b, axes, axis_idx + 1, params)
	if lo == hi or t == 0.0:
		return v_lo
	var hi_b: Array = _select_axis(bindings, axis, hi)
	var v_hi = _interp_recursive(hi_b, axes, axis_idx + 1, params)
	var is_last: bool = hi == float(uniq[uniq.size() - 1])
	var curve = _pick_closest_curve(lo_b, axes, axis_idx + 1, params)
	if curve == null and is_last:
		curve = _pick_closest_curve(hi_b, axes, axis_idx + 1, params)
	var eased: float = evaluate_curve(t, curve)
	if eased == 0.0:
		return v_lo
	if eased == 1.0:
		return v_hi
	return _lerp_value(v_lo, v_hi, eased)

static func _combine(prop: String, a, b):
	match prop:
		"scale":
			return [float(a[0]) * float(b[0]), float(a[1]) * float(b[1])]
		"multiplyColor":
			return [float(a[0]) * float(b[0]), float(a[1]) * float(b[1]), float(a[2]) * float(b[2]), float(a[3]) * float(b[3])]
		"screenColor":
			return [
				_clamp01(float(a[0]) + float(b[0]) - float(a[0]) * float(b[0])),
				_clamp01(float(a[1]) + float(b[1]) - float(a[1]) * float(b[1])),
				_clamp01(float(a[2]) + float(b[2]) - float(a[2]) * float(b[2])),
				_clamp01(float(a[3]) + float(b[3]) - float(a[3]) * float(b[3])),
			]
		"opacity":
			return float(a) * float(b)
		"rotation", "drawOrder":
			return float(a) + float(b)
		"position":
			return [float(a[0]) + float(b[0]), float(a[1]) + float(b[1])]
		"warp_deltas", "vertex_deltas":
			var len: int = maxi(a.size(), b.size())
			var out: Array = []
			for i in range(len):
				var pa: Array = a[i] if i < a.size() else [0.0, 0.0]
				var pb: Array = b[i] if i < b.size() else [0.0, 0.0]
				out.append([float(pa[0]) + float(pb[0]), float(pa[1]) + float(pb[1])])
			return out
		_:
			return _clone_value(b)

static func evaluate_keyforms(keyforms: Array, params: Dictionary) -> Dictionary:
	var groups: Array = []
	var sig_map: Dictionary = {}
	for kf in keyforms:
		var coords: Dictionary = kf["coords"]
		var axes: Array = coords.keys()
		axes.sort()
		var sig: String = "%s\n%s\n%s" % [kf["targetId"], kf["property"], ",".join(axes)]
		if sig_map.has(sig):
			groups[int(sig_map[sig])]["list"].append(kf)
		else:
			sig_map[sig] = groups.size()
			groups.append({
				"targetId": kf["targetId"],
				"property": kf["property"],
				"axes": axes,
				"list": [kf],
			})
	var result: Dictionary = {}
	for g in groups:
		var val = _interp_recursive(g["list"], g["axes"], 0, params)
		var tid: String = g["targetId"]
		var prop: String = g["property"]
		if not result.has(tid):
			result[tid] = {}
		var pm: Dictionary = result[tid]
		pm[prop] = _combine(prop, pm[prop], val) if pm.has(prop) else val
	return result
