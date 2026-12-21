import { PhysicsRigDef } from "@openrig/spec";

interface RigState {
  value: number;
  velocity: number;
  lastInput: number;
  initialized: boolean;
}

const FIXED_DT = 1 / 120;
const MAX_DT = 0.1;

export class PhysicsEngine {
  private states = new Map<string, RigState>();
  private accumulator = 0;
  private elapsed = 0;

  reset(): void {
    this.states.clear();
    this.accumulator = 0;
    this.elapsed = 0;
  }

  step(
    dt: number,
    rigs: PhysicsRigDef[],
    params: Record<string, number>,
  ): Record<string, number> {
    const safeDt = Math.max(0, Math.min(MAX_DT, dt));
    const outputs: Record<string, number> = {};

    if (rigs.length === 0) return outputs;

    this.accumulator += safeDt;

    if (this.accumulator < FIXED_DT && safeDt === 0) {
      for (const rig of rigs) {
        if (!rig.enabled) continue;
        const st = this.states.get(rig.id);
        outputs[rig.outputParamId] = st ? st.value : 0;
      }
      return outputs;
    }

    while (this.accumulator >= FIXED_DT) {
      this.accumulator -= FIXED_DT;
      this.elapsed += FIXED_DT;

      for (const rig of rigs) {
        if (!rig.enabled) continue;
        let st = this.states.get(rig.id);
        const inp = params[rig.inputParamId] ?? 0;
        if (!st) {
          st = { value: 0, velocity: 0, lastInput: inp, initialized: true };
          this.states.set(rig.id, st);
        }

        const inputVel = (inp - st.lastInput) / FIXED_DT;
        st.lastInput = inp;

        const wind =
          rig.windAmplitude *
          (Math.sin(this.elapsed * rig.windFrequency * Math.PI * 2) +
            0.35 * Math.sin(this.elapsed * rig.windFrequency * Math.PI * 4.7));

        const target = inp * rig.scale + wind + rig.gravity;
        // Second-order spring-damper with gentle inertial kick from input velocity
        const accel =
          -rig.stiffness * (st.value - target) -
          rig.damping * st.velocity +
          inputVel * 0.08 * rig.scale;

        st.velocity += accel * FIXED_DT;
        st.value += st.velocity * FIXED_DT;

        // Clamp runaway oscillation
        if (!Number.isFinite(st.value) || Math.abs(st.value) > 10) {
          st.value = Math.max(-10, Math.min(10, Number.isFinite(st.value) ? st.value : 0));
          st.velocity = 0;
        }
      }
    }

    for (const rig of rigs) {
      if (!rig.enabled) continue;
      const st = this.states.get(rig.id);
      outputs[rig.outputParamId] = st ? st.value : 0;
    }
    return outputs;
  }
}
