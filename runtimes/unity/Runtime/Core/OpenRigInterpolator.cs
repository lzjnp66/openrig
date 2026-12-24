using System;
using System.Collections.Generic;
using System.Linq;

namespace OpenRig.Runtime.Core
{
    public static class OpenRigInterpolator
    {
        private static double Clamp01(double v) => v <= 0 ? 0 : (v >= 1 ? 1 : v);

        private static double EvaluateCubicBezier(double t, double x1, double y1, double x2, double y2)
        {
            if (t <= 0) return 0;
            if (t >= 1) return 1;
            if (x1 == y1 && x2 == y2) return t;

            double cx = 3 * x1;
            double bx = 3 * (x2 - x1) - cx;
            double ax = 1 - cx - bx;

            double cy = 3 * y1;
            double by = 3 * (y2 - y1) - cy;
            double ay = 1 - cy - by;

            double SampleX(double u) => ((ax * u + bx) * u + cx) * u;
            double SampleY(double u) => ((ay * u + by) * u + cy) * u;
            double SampleDx(double u) => (3 * ax * u + 2 * bx) * u + cx;

            double lo = 0, hi = 1, u = t;
            for (int i = 0; i < 8; i++)
            {
                double err = SampleX(u) - t;
                if (Math.Abs(err) < 1e-7) return SampleY(u);
                if (err < 0) lo = u; else hi = u;
                double dx = SampleDx(u);
                if (Math.Abs(dx) < 1e-6) u = (lo + hi) * 0.5;
                else
                {
                    double next = u - err / dx;
                    u = (next > lo && next < hi) ? next : (lo + hi) * 0.5;
                }
            }
            for (int i = 0; i < 24; i++)
            {
                double err = SampleX(u) - t;
                if (Math.Abs(err) < 1e-7) break;
                if (err < 0) lo = u; else hi = u;
                u = (lo + hi) * 0.5;
            }
            return SampleY(u);
        }

        public static double EvaluateCurve(double t, KeyformCurve? curve)
        {
            if (curve == null || curve.Kind == CurveKind.Linear) return t;
            return curve.Kind switch
            {
                CurveKind.Step => t >= 1 ? 1 : 0,
                CurveKind.EaseIn => EvaluateCubicBezier(t, 0.42, 0, 1, 1),
                CurveKind.EaseOut => EvaluateCubicBezier(t, 0, 0, 0.58, 1),
                CurveKind.EaseInOut => EvaluateCubicBezier(t, 0.42, 0, 0.58, 1),
                CurveKind.CubicBezier => EvaluateCubicBezier(t, curve.X1, curve.Y1, curve.X2, curve.Y2),
                _ => t
            };
        }

        private static KeyformValue LerpValue(KeyformValue a, KeyformValue b, double t)
        {
            if (a.Kind == KeyformValueKind.Number && b.Kind == KeyformValueKind.Number)
                return new KeyformValue { Kind = KeyformValueKind.Number, Number = a.Number + (b.Number - a.Number) * t };
            if (a.Kind == KeyformValueKind.Vec2 && b.Kind == KeyformValueKind.Vec2)
                return new KeyformValue { Kind = KeyformValueKind.Vec2, Vec = new Vec2(a.Vec.X + (b.Vec.X - a.Vec.X) * t, a.Vec.Y + (b.Vec.Y - a.Vec.Y) * t) };
            if (a.Kind == KeyformValueKind.Color4 && b.Kind == KeyformValueKind.Color4)
                return new KeyformValue
                {
                    Kind = KeyformValueKind.Color4,
                    Color = new Color4(
                        a.Color.R + (b.Color.R - a.Color.R) * t,
                        a.Color.G + (b.Color.G - a.Color.G) * t,
                        a.Color.B + (b.Color.B - a.Color.B) * t,
                        a.Color.A + (b.Color.A - a.Color.A) * t)
                };
            if (a.Kind == KeyformValueKind.Vec2List && b.Kind == KeyformValueKind.Vec2List)
            {
                int len = Math.Min(a.Points.Length, b.Points.Length);
                var pts = new Vec2[len];
                for (int i = 0; i < len; i++)
                    pts[i] = new Vec2(a.Points[i].X + (b.Points[i].X - a.Points[i].X) * t, a.Points[i].Y + (b.Points[i].Y - a.Points[i].Y) * t);
                return new KeyformValue { Kind = KeyformValueKind.Vec2List, Points = pts };
            }
            return t < 0.5 ? a.Clone() : b.Clone();
        }

        private static (double lo, double hi, double t) FindBracketingKeys(List<double> sorted, double target)
        {
            if (sorted.Count == 1 || target <= sorted[0]) return (sorted[0], sorted[0], 0);
            double last = sorted[^1];
            if (target >= last) return (last, last, 0);
            for (int i = 0; i < sorted.Count - 1; i++)
            {
                double lo = sorted[i], hi = sorted[i + 1];
                if (target >= lo && target <= hi)
                    return (lo, hi, hi == lo ? 0 : (target - lo) / (hi - lo));
            }
            return (last, last, 0);
        }

        private static List<KeyformBinding> SelectAxisBindings(List<KeyformBinding> bindings, string axis, double targetCoord)
        {
            var exact = bindings.Where(b => b.Coords.TryGetValue(axis, out var v) && v == targetCoord).ToList();
            if (exact.Count > 0) return exact;

            double? bestCoord = null;
            double bestDist = double.PositiveInfinity;
            foreach (var b in bindings)
            {
                if (!b.Coords.TryGetValue(axis, out var v)) continue;
                double d = Math.Abs(v - targetCoord);
                if (d < bestDist) { bestDist = d; bestCoord = v; }
            }
            return bestCoord.HasValue
                ? bindings.Where(b => b.Coords.TryGetValue(axis, out var v) && v == bestCoord.Value).ToList()
                : bindings;
        }

        private static KeyformCurve? PickClosestCurve(
            List<KeyformBinding> bindings,
            string[] axes,
            int startAxisIndex,
            Dictionary<string, double> parameters)
        {
            KeyformCurve? bestCurve = null;
            double bestDistSq = double.PositiveInfinity;
            foreach (var b in bindings)
            {
                if (b.Curve == null) continue;
                if (startAxisIndex >= axes.Length) return b.Curve;
                double distSq = 0;
                for (int i = startAxisIndex; i < axes.Length; i++)
                {
                    var ax = axes[i];
                    double bv = b.Coords.TryGetValue(ax, out var c) ? c : 0;
                    double pv = parameters.TryGetValue(ax, out var p) ? p : 0;
                    double diff = bv - pv;
                    distSq += diff * diff;
                }
                if (distSq < bestDistSq) { bestDistSq = distSq; bestCurve = b.Curve; }
            }
            return bestCurve;
        }

        private static KeyformValue InterpolateRecursive(
            List<KeyformBinding> bindings,
            string[] axes,
            int axisIndex,
            Dictionary<string, double> parameters)
        {
            if (bindings.Count == 1) return bindings[0].Value.Clone();
            if (axisIndex >= axes.Length) return bindings[^1].Value.Clone();

            string axis = axes[axisIndex];
            var unique = new List<double>();
            foreach (var b in bindings)
            {
                if (b.Coords.TryGetValue(axis, out var v) && !unique.Contains(v))
                    unique.Add(v);
            }
            if (unique.Count <= 1) return InterpolateRecursive(bindings, axes, axisIndex + 1, parameters);

            unique.Sort();
            double current = parameters.TryGetValue(axis, out var cv) ? cv : 0;
            var (lo, hi, t) = FindBracketingKeys(unique, current);

            var loBindings = SelectAxisBindings(bindings, axis, lo);
            var valLo = InterpolateRecursive(loBindings, axes, axisIndex + 1, parameters);
            if (lo == hi || t == 0) return valLo;

            var hiBindings = SelectAxisBindings(bindings, axis, hi);
            var valHi = InterpolateRecursive(hiBindings, axes, axisIndex + 1, parameters);
            bool isLastSegment = hi == unique[^1];
            var segCurve = PickClosestCurve(loBindings, axes, axisIndex + 1, parameters)
                ?? (isLastSegment ? PickClosestCurve(hiBindings, axes, axisIndex + 1, parameters) : null);
            double easedT = EvaluateCurve(t, segCurve);
            if (easedT == 0) return valLo;
            if (easedT == 1) return valHi;
            return LerpValue(valLo, valHi, easedT);
        }

        private static KeyformValue CombineValues(string property, KeyformValue a, KeyformValue b)
        {
            if (property == "scale" && a.Kind == KeyformValueKind.Vec2 && b.Kind == KeyformValueKind.Vec2)
                return new KeyformValue { Kind = KeyformValueKind.Vec2, Vec = new Vec2(a.Vec.X * b.Vec.X, a.Vec.Y * b.Vec.Y) };
            if (property == "multiplyColor" && a.Kind == KeyformValueKind.Color4 && b.Kind == KeyformValueKind.Color4)
                return new KeyformValue { Kind = KeyformValueKind.Color4, Color = new Color4(a.Color.R * b.Color.R, a.Color.G * b.Color.G, a.Color.B * b.Color.B, a.Color.A * b.Color.A) };
            if (property == "screenColor" && a.Kind == KeyformValueKind.Color4 && b.Kind == KeyformValueKind.Color4)
                return new KeyformValue
                {
                    Kind = KeyformValueKind.Color4,
                    Color = new Color4(
                        Clamp01(a.Color.R + b.Color.R - a.Color.R * b.Color.R),
                        Clamp01(a.Color.G + b.Color.G - a.Color.G * b.Color.G),
                        Clamp01(a.Color.B + b.Color.B - a.Color.B * b.Color.B),
                        Clamp01(a.Color.A + b.Color.A - a.Color.A * b.Color.A))
                };
            if (property == "opacity" && a.Kind == KeyformValueKind.Number && b.Kind == KeyformValueKind.Number)
                return new KeyformValue { Kind = KeyformValueKind.Number, Number = a.Number * b.Number };
            if (property is "rotation" or "drawOrder" && a.Kind == KeyformValueKind.Number && b.Kind == KeyformValueKind.Number)
                return new KeyformValue { Kind = KeyformValueKind.Number, Number = a.Number + b.Number };
            if (property == "position" && a.Kind == KeyformValueKind.Vec2 && b.Kind == KeyformValueKind.Vec2)
                return new KeyformValue { Kind = KeyformValueKind.Vec2, Vec = new Vec2(a.Vec.X + b.Vec.X, a.Vec.Y + b.Vec.Y) };
            if (property is "warp_deltas" or "vertex_deltas" && a.Kind == KeyformValueKind.Vec2List && b.Kind == KeyformValueKind.Vec2List)
            {
                int len = Math.Max(a.Points.Length, b.Points.Length);
                var pts = new Vec2[len];
                for (int i = 0; i < len; i++)
                {
                    var pa = i < a.Points.Length ? a.Points[i] : new Vec2(0, 0);
                    var pb = i < b.Points.Length ? b.Points[i] : new Vec2(0, 0);
                    pts[i] = new Vec2(pa.X + pb.X, pa.Y + pb.Y);
                }
                return new KeyformValue { Kind = KeyformValueKind.Vec2List, Points = pts };
            }
            return b.Clone();
        }

        private sealed class Group
        {
            public string TargetId = "";
            public string Property = "";
            public string[] Axes = Array.Empty<string>();
            public List<KeyformBinding> List = new();
        }

        public static Dictionary<string, Dictionary<string, KeyformValue>> EvaluateKeyforms(
            List<KeyformBinding> keyforms,
            Dictionary<string, double> parameters)
        {
            var groups = new List<Group>();
            var sigMap = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var kf in keyforms)
            {
                var axes = kf.Coords.Keys.OrderBy(k => k, StringComparer.Ordinal).ToArray();
                string sig = $"{kf.TargetId}\0{kf.Property}\0{string.Join(",", axes)}";
                if (sigMap.TryGetValue(sig, out int idx))
                {
                    groups[idx].List.Add(kf);
                }
                else
                {
                    sigMap[sig] = groups.Count;
                    groups.Add(new Group { TargetId = kf.TargetId, Property = kf.Property, Axes = axes, List = new List<KeyformBinding> { kf } });
                }
            }

            var result = new Dictionary<string, Dictionary<string, KeyformValue>>(StringComparer.Ordinal);
            foreach (var g in groups)
            {
                var val = InterpolateRecursive(g.List, g.Axes, 0, parameters);
                if (!result.TryGetValue(g.TargetId, out var propMap))
                {
                    propMap = new Dictionary<string, KeyformValue>(StringComparer.Ordinal);
                    result[g.TargetId] = propMap;
                }
                propMap[g.Property] = propMap.TryGetValue(g.Property, out var existing)
                    ? CombineValues(g.Property, existing, val)
                    : val;
            }
            return result;
        }
    }
}
