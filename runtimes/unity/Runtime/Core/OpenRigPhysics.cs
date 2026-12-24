using System;
using System.Collections.Generic;

namespace OpenRig.Runtime.Core
{
    public sealed class OpenRigPhysics
    {
        private const double FixedDt = 1.0 / 120.0;
        private const double MaxDt = 0.1;

        private sealed class RigState
        {
            public double Value;
            public double Velocity;
            public double LastInput;
        }

        private readonly Dictionary<string, RigState> _states = new(StringComparer.Ordinal);
        private double _accumulator;
        private double _elapsed;

        public void Reset()
        {
            _states.Clear();
            _accumulator = 0;
            _elapsed = 0;
        }

        public Dictionary<string, double> Step(
            double dt,
            List<PhysicsRigDef> rigs,
            Dictionary<string, double> parameters)
        {
            double safeDt = Math.Max(0, Math.Min(MaxDt, dt));
            var outputs = new Dictionary<string, double>(StringComparer.Ordinal);
            if (rigs.Count == 0) return outputs;

            _accumulator += safeDt;
            if (_accumulator < FixedDt && safeDt == 0)
            {
                foreach (var rig in rigs)
                {
                    if (!rig.Enabled) continue;
                    outputs[rig.OutputParamId] = _states.TryGetValue(rig.Id, out var st) ? st.Value : 0;
                }
                return outputs;
            }

            while (_accumulator >= FixedDt)
            {
                _accumulator -= FixedDt;
                _elapsed += FixedDt;

                foreach (var rig in rigs)
                {
                    if (!rig.Enabled) continue;
                    double inp = parameters.TryGetValue(rig.InputParamId, out var pv) ? pv : 0;
                    if (!_states.TryGetValue(rig.Id, out var st))
                    {
                        st = new RigState { Value = 0, Velocity = 0, LastInput = inp };
                        _states[rig.Id] = st;
                    }

                    double inputVel = (inp - st.LastInput) / FixedDt;
                    st.LastInput = inp;

                    double wind = rig.WindAmplitude * (
                        Math.Sin(_elapsed * rig.WindFrequency * Math.PI * 2.0) +
                        0.35 * Math.Sin(_elapsed * rig.WindFrequency * Math.PI * 4.7));

                    double target = inp * rig.Scale + wind + rig.Gravity;
                    double accel = -rig.Stiffness * (st.Value - target)
                        - rig.Damping * st.Velocity
                        + inputVel * 0.08 * rig.Scale;

                    st.Velocity += accel * FixedDt;
                    st.Value += st.Velocity * FixedDt;

                    if (double.IsNaN(st.Value) || double.IsInfinity(st.Value) || Math.Abs(st.Value) > 10.0)
                    {
                        st.Value = (double.IsNaN(st.Value) || double.IsInfinity(st.Value))
                            ? 0
                            : Math.Max(-10.0, Math.Min(10.0, st.Value));
                        st.Velocity = 0;
                    }
                }
            }

            foreach (var rig in rigs)
            {
                if (!rig.Enabled) continue;
                outputs[rig.OutputParamId] = _states.TryGetValue(rig.Id, out var st) ? st.Value : 0;
            }
            return outputs;
        }
    }
}
