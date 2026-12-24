use std::collections::HashMap;
use std::f64::consts::PI;
use crate::spec::PhysicsRigDef;

const FIXED_DT: f64 = 1.0 / 120.0;
const MAX_DT: f64 = 0.1;

#[derive(Debug, Clone)]
struct RigState {
    value: f64,
    velocity: f64,
    last_input: f64,
}

#[derive(Debug, Default)]
pub struct PhysicsEngine {
    states: HashMap<String, RigState>,
    accumulator: f64,
    elapsed: f64,
}

impl PhysicsEngine {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn reset(&mut self) {
        self.states.clear();
        self.accumulator = 0.0;
        self.elapsed = 0.0;
    }

    pub fn step(
        &mut self,
        dt: f64,
        rigs: &[PhysicsRigDef],
        params: &HashMap<String, f64>,
    ) -> HashMap<String, f64> {
        let safe_dt = dt.max(0.0).min(MAX_DT);
        let mut outputs = HashMap::new();
        if rigs.is_empty() {
            return outputs;
        }

        self.accumulator += safe_dt;
        if self.accumulator < FIXED_DT && safe_dt == 0.0 {
            for rig in rigs {
                if !rig.enabled {
                    continue;
                }
                let val = self.states.get(&rig.id).map(|s| s.value).unwrap_or(0.0);
                outputs.insert(rig.output_param_id.clone(), val);
            }
            return outputs;
        }

        while self.accumulator >= FIXED_DT {
            self.accumulator -= FIXED_DT;
            self.elapsed += FIXED_DT;

            for rig in rigs {
                if !rig.enabled {
                    continue;
                }
                let inp = params.get(&rig.input_param_id).copied().unwrap_or(0.0);
                let st = self.states.entry(rig.id.clone()).or_insert(RigState {
                    value: 0.0,
                    velocity: 0.0,
                    last_input: inp,
                });

                let input_vel = (inp - st.last_input) / FIXED_DT;
                st.last_input = inp;

                let wind = rig.wind_amplitude
                    * ((self.elapsed * rig.wind_frequency * PI * 2.0).sin()
                        + 0.35 * (self.elapsed * rig.wind_frequency * PI * 4.7).sin());

                let target = inp * rig.scale + wind + rig.gravity;
                let accel = -rig.stiffness * (st.value - target)
                    - rig.damping * st.velocity
                    + input_vel * 0.08 * rig.scale;

                st.velocity += accel * FIXED_DT;
                st.value += st.velocity * FIXED_DT;

                if !st.value.is_finite() || st.value.abs() > 10.0 {
                    st.value = if st.value.is_finite() {
                        st.value.max(-10.0).min(10.0)
                    } else {
                        0.0
                    };
                    st.velocity = 0.0;
                }
            }
        }

        for rig in rigs {
            if !rig.enabled {
                continue;
            }
            let val = self.states.get(&rig.id).map(|s| s.value).unwrap_or(0.0);
            outputs.insert(rig.output_param_id.clone(), val);
        }
        outputs
    }
}
