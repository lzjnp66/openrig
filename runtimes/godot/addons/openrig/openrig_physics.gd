class_name OpenRigPhysics
extends RefCounted

const FIXED_DT: float = 1.0 / 120.0
const MAX_DT: float = 0.1

var _states: Dictionary = {}
var _accumulator: float = 0.0
var _elapsed: float = 0.0

func reset() -> void:
	_states.clear()
	_accumulator = 0.0
	_elapsed = 0.0

func step(dt: float, rigs: Array, params: Dictionary) -> Dictionary:
	var safe_dt: float = clampf(dt, 0.0, MAX_DT)
	var outputs: Dictionary = {}
	if rigs.is_empty():
		return outputs

	_accumulator += safe_dt
	if _accumulator < FIXED_DT and safe_dt == 0.0:
		for rig in rigs:
			if not rig.get("enabled", true):
				continue
			var st: Dictionary = _states.get(rig["id"], {})
			outputs[rig["outputParamId"]] = float(st.get("value", 0.0))
		return outputs

	while _accumulator >= FIXED_DT:
		_accumulator -= FIXED_DT
		_elapsed += FIXED_DT
		for rig in rigs:
			if not rig.get("enabled", true):
				continue
			var rig_id: String = rig["id"]
			var inp: float = float(params.get(rig["inputParamId"], 0.0))
			if not _states.has(rig_id):
				_states[rig_id] = {"value": 0.0, "velocity": 0.0, "last_input": inp}
			var st: Dictionary = _states[rig_id]
			var input_vel: float = (inp - float(st["last_input"])) / FIXED_DT
			st["last_input"] = inp

			var wind_amp: float = float(rig.get("windAmplitude", 0.2))
			var wind_freq: float = float(rig.get("windFrequency", 0.45))
			var wind: float = wind_amp * (
				sin(_elapsed * wind_freq * TAU) +
				0.35 * sin(_elapsed * wind_freq * PI * 4.7)
			)
			var scale_v: float = float(rig.get("scale", 1.0))
			var gravity: float = float(rig.get("gravity", 0.0))
			var stiffness: float = float(rig.get("stiffness", 28.0))
			var damping: float = float(rig.get("damping", 4.5))
			var target: float = inp * scale_v + wind + gravity
			var val: float = float(st["value"])
			var vel: float = float(st["velocity"])
			var accel: float = -stiffness * (val - target) - damping * vel + input_vel * 0.08 * scale_v
			vel += accel * FIXED_DT
			val += vel * FIXED_DT
			if is_nan(val) or is_inf(val) or absf(val) > 10.0:
				val = 0.0 if (is_nan(val) or is_inf(val)) else clampf(val, -10.0, 10.0)
				vel = 0.0
			st["value"] = val
			st["velocity"] = vel

	for rig in rigs:
		if not rig.get("enabled", true):
			continue
		var st: Dictionary = _states.get(rig["id"], {})
		outputs[rig["outputParamId"]] = float(st.get("value", 0.0))
	return outputs
