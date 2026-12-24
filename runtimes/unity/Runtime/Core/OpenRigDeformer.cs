using System;
using System.Collections.Generic;

namespace OpenRig.Runtime.Core
{
    public sealed class EvaluatedTransformStep
    {
        public string Type = "mesh";
        public Vec2 Pivot;
        public Vec2 Position;
        public Vec2 Translation;
        public double Rotation;
        public Vec2 Scale = new(1, 1);
        public double Opacity = 1;
        public double DrawOrder;
        public Vec2[]? VertexDeltas;
        public Color4 MultiplyColor = Color4.DefaultMultiply;
        public Color4 ScreenColor = Color4.DefaultScreen;

        public WarpBounds Bounds = new();
        public int Cols;
        public int Rows;
        public string Interpolation = "bilinear";
        public Vec2[] ControlPoints = Array.Empty<Vec2>();
    }

    public static class OpenRigDeformer
    {
        private static double CatmullRom1D(double p0, double p1, double p2, double p3, double t)
        {
            double t2 = t * t;
            double t3 = t2 * t;
            double val = 0.5 * (
                2 * p1 +
                (-p0 + p2) * t +
                (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
                (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
            double lo = Math.Min(p1, p2);
            double hi = Math.Max(p1, p2);
            return Math.Max(lo, Math.Min(hi, val));
        }

        private static Vec2 SampleGrid(int cols, int rows, Vec2[] pts, int c, int r)
        {
            int cc = Math.Max(0, Math.Min(cols - 1, c));
            int rr = Math.Max(0, Math.Min(rows - 1, r));
            return pts[rr * cols + cc];
        }

        public static Vec2 EvaluateWarpPoint(
            double u,
            double v,
            int cols,
            int rows,
            Vec2[] controlPoints,
            string interpolation)
        {
            int maxC = cols - 1;
            int maxR = rows - 1;
            double gx = u * maxC;
            double gy = v * maxR;
            int ci = Math.Max(0, Math.Min(maxC - 1, (int)Math.Floor(gx)));
            int ri = Math.Max(0, Math.Min(maxR - 1, (int)Math.Floor(gy)));
            double tx = gx - ci;
            double ty = gy - ri;

            if (interpolation == "bilinear" || cols < 4 || rows < 4)
            {
                var p00 = SampleGrid(cols, rows, controlPoints, ci, ri);
                var p10 = SampleGrid(cols, rows, controlPoints, ci + 1, ri);
                var p01 = SampleGrid(cols, rows, controlPoints, ci, ri + 1);
                var p11 = SampleGrid(cols, rows, controlPoints, ci + 1, ri + 1);

                double topX = p00.X + (p10.X - p00.X) * tx;
                double topY = p00.Y + (p10.Y - p00.Y) * tx;
                double botX = p01.X + (p11.X - p01.X) * tx;
                double botY = p01.Y + (p11.Y - p01.Y) * tx;
                return new Vec2(topX + (botX - topX) * ty, topY + (botY - topY) * ty);
            }

            double cx = Math.Max(0, Math.Min(1, tx));
            double cy = Math.Max(0, Math.Min(1, ty));

            double[] rowX = new double[4];
            double[] rowY = new double[4];
            for (int m = -1; m <= 2; m++)
            {
                var p0 = SampleGrid(cols, rows, controlPoints, ci - 1, ri + m);
                var p1 = SampleGrid(cols, rows, controlPoints, ci, ri + m);
                var p2 = SampleGrid(cols, rows, controlPoints, ci + 1, ri + m);
                var p3 = SampleGrid(cols, rows, controlPoints, ci + 2, ri + m);
                rowX[m + 1] = CatmullRom1D(p0.X, p1.X, p2.X, p3.X, cx);
                rowY[m + 1] = CatmullRom1D(p0.Y, p1.Y, p2.Y, p3.Y, cx);
            }

            double outX = CatmullRom1D(rowX[0], rowX[1], rowX[2], rowX[3], cy);
            double outY = CatmullRom1D(rowY[0], rowY[1], rowY[2], rowY[3], cy);

            if (tx != cx || ty != cy)
            {
                var clamped = EvaluateWarpPoint(
                    Math.Max(0, Math.Min(1, u)),
                    Math.Max(0, Math.Min(1, v)),
                    cols, rows, controlPoints, "bilinear");
                var raw = EvaluateWarpPoint(u, v, cols, rows, controlPoints, "bilinear");
                outX += raw.X - clamped.X;
                outY += raw.Y - clamped.Y;
            }
            return new Vec2(outX, outY);
        }

        private static Vec2 ApplyPivotAffine(Vec2 pt, Vec2 pivot, Vec2 scale, double rotationDeg, Vec2 translation)
        {
            double rad = rotationDeg * Math.PI / 180.0;
            double cos = Math.Cos(rad);
            double sin = Math.Sin(rad);
            double dx = (pt.X - pivot.X) * scale.X;
            double dy = (pt.Y - pivot.Y) * scale.Y;
            return new Vec2(pivot.X + dx * cos - dy * sin + translation.X, pivot.Y + dx * sin + dy * cos + translation.Y);
        }

        public static Vec2 ApplyDeformerChain(Vec2 pt, List<EvaluatedTransformStep> chain)
        {
            var cur = pt;
            foreach (var step in chain)
            {
                if (step.Type == "rotation_deformer")
                {
                    cur = ApplyPivotAffine(cur, step.Position, step.Scale, step.Rotation, step.Translation);
                }
                else if (step.Type == "mesh")
                {
                    cur = ApplyPivotAffine(cur, step.Pivot, step.Scale, step.Rotation, step.Translation);
                }
                else
                {
                    double u = (cur.X - step.Bounds.X) / step.Bounds.Width;
                    double v = (cur.Y - step.Bounds.Y) / step.Bounds.Height;
                    cur = EvaluateWarpPoint(u, v, step.Cols, step.Rows, step.ControlPoints, step.Interpolation);
                }
            }
            return cur;
        }
    }
}
