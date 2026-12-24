using System;
using System.Collections.Generic;
using System.Linq;

namespace OpenRig.Runtime.Core
{
    public sealed class OpenRigRuntime
    {
        private readonly OpenRigProject _project;
        private readonly OpenRigPhysics _physics = new();

        public OpenRigRuntime(OpenRigProject project)
        {
            _project = project;
        }

        public void ResetPhysics() => _physics.Reset();

        private static double Clamp01(double v) => v <= 0 ? 0 : (v >= 1 ? 1 : v);

        private sealed class MeshData
        {
            public double[] Vertices = Array.Empty<double>();
            public double[] Uvs = Array.Empty<double>();
            public int[] Indices = Array.Empty<int>();
            public double Width;
            public double Height;
        }

        private static MeshData BuildMeshData(SceneNode node, AssetDef asset)
        {
            if (node.MeshSpec.Kind == "custom")
            {
                return new MeshData
                {
                    Vertices = (double[])node.MeshSpec.Vertices.Clone(),
                    Uvs = (double[])node.MeshSpec.Uvs.Clone(),
                    Indices = (int[])node.MeshSpec.Triangles.Clone(),
                    Width = asset.Width,
                    Height = asset.Height
                };
            }

            int cols = Math.Max(1, node.MeshSpec.Cols);
            int rows = Math.Max(1, node.MeshSpec.Rows);
            int vxCount = (cols + 1) * (rows + 1);
            var verts = new double[vxCount * 2];
            var uvs = new double[vxCount * 2];
            var indices = new int[cols * rows * 6];
            int vi = 0;
            for (int r = 0; r <= rows; r++)
            {
                double v = (double)r / rows;
                for (int c = 0; c <= cols; c++)
                {
                    double u = (double)c / cols;
                    verts[vi] = u * asset.Width;
                    verts[vi + 1] = v * asset.Height;
                    uvs[vi] = u;
                    uvs[vi + 1] = v;
                    vi += 2;
                }
            }
            int ii = 0, stride = cols + 1;
            for (int r = 0; r < rows; r++)
            {
                for (int c = 0; c < cols; c++)
                {
                    int a = r * stride + c;
                    int b = a + 1;
                    int d = a + stride;
                    int e = d + 1;
                    indices[ii++] = a;
                    indices[ii++] = b;
                    indices[ii++] = e;
                    indices[ii++] = a;
                    indices[ii++] = e;
                    indices[ii++] = d;
                }
            }
            return new MeshData { Vertices = verts, Uvs = uvs, Indices = indices, Width = asset.Width, Height = asset.Height };
        }

        private static BoundsRect ComputeBounds(double[] vertices)
        {
            if (vertices.Length < 2) return new BoundsRect { X = 0, Y = 0, Width = 1, Height = 1 };
            double minX = double.PositiveInfinity, minY = double.PositiveInfinity;
            double maxX = double.NegativeInfinity, maxY = double.NegativeInfinity;
            for (int i = 0; i < vertices.Length; i += 2)
            {
                double wx = vertices[i], wy = vertices[i + 1];
                if (wx < minX) minX = wx;
                if (wy < minY) minY = wy;
                if (wx > maxX) maxX = wx;
                if (wy > maxY) maxY = wy;
            }
            return new BoundsRect { X = minX, Y = minY, Width = Math.Max(1, maxX - minX), Height = Math.Max(1, maxY - minY) };
        }

        public EvaluatedFrame Step(double dt, Dictionary<string, double>? overrides = null)
        {
            double safeDt = Math.Max(0, dt);

            // Step 2: Parameter Assembly
            var parameters = new Dictionary<string, double>(StringComparer.Ordinal);
            foreach (var p in _project.Parameters) parameters[p.Id] = p.Default;
            if (overrides != null)
            {
                foreach (var kv in overrides) parameters[kv.Key] = kv.Value;
            }

            // Step 3: Physics Step
            var physOut = _physics.Step(safeDt, _project.Physics, parameters);
            foreach (var kv in physOut)
            {
                if (overrides == null || !overrides.ContainsKey(kv.Key))
                    parameters[kv.Key] = kv.Value;
            }

            // Step 4: Keyform Evaluation
            var evalProps = OpenRigInterpolator.EvaluateKeyforms(_project.Keyforms, parameters);
            var nodeMap = new Dictionary<string, SceneNode>(StringComparer.Ordinal);
            foreach (var n in _project.Nodes) nodeMap[n.Id] = n;

            var stepMap = new Dictionary<string, EvaluatedTransformStep>(StringComparer.Ordinal);
            foreach (var n in _project.Nodes)
            {
                evalProps.TryGetValue(n.Id, out var props);
                if (n.Type == "rotation_deformer")
                {
                    var dPos = props != null && props.TryGetValue("position", out var pv) && pv.Kind == KeyformValueKind.Vec2 ? pv.Vec : new Vec2(0, 0);
                    var dRot = props != null && props.TryGetValue("rotation", out var rv) && rv.Kind == KeyformValueKind.Number ? rv.Number : 0;
                    var dSc = props != null && props.TryGetValue("scale", out var sv) && sv.Kind == KeyformValueKind.Vec2 ? sv.Vec : new Vec2(1, 1);
                    stepMap[n.Id] = new EvaluatedTransformStep
                    {
                        Type = "rotation_deformer",
                        Position = n.Position,
                        Translation = dPos,
                        Rotation = n.Rotation + dRot,
                        Scale = new Vec2(n.Scale.X * dSc.X, n.Scale.Y * dSc.Y)
                    };
                }
                else if (n.Type == "warp_deformer")
                {
                    var deltas = props != null && props.TryGetValue("warp_deltas", out var wv) && wv.Kind == KeyformValueKind.Vec2List ? wv.Points : null;
                    var pts = new Vec2[n.ControlPoints.Length];
                    for (int i = 0; i < pts.Length; i++)
                    {
                        var d = deltas != null && i < deltas.Length ? deltas[i] : new Vec2(0, 0);
                        pts[i] = new Vec2(n.ControlPoints[i].X + d.X, n.ControlPoints[i].Y + d.Y);
                    }
                    stepMap[n.Id] = new EvaluatedTransformStep
                    {
                        Type = "warp_deformer",
                        Bounds = n.Bounds,
                        Cols = n.Cols,
                        Rows = n.Rows,
                        Interpolation = n.Interpolation,
                        ControlPoints = pts
                    };
                }
                else
                {
                    _project.Assets.TryGetValue(n.AssetId, out var asset);
                    double aw = asset?.Width ?? 0;
                    double ah = asset?.Height ?? 0;
                    var dPos = props != null && props.TryGetValue("position", out var pv) && pv.Kind == KeyformValueKind.Vec2 ? pv.Vec : new Vec2(0, 0);
                    var dRot = props != null && props.TryGetValue("rotation", out var rv) && rv.Kind == KeyformValueKind.Number ? rv.Number : 0;
                    var dSc = props != null && props.TryGetValue("scale", out var sv) && sv.Kind == KeyformValueKind.Vec2 ? sv.Vec : new Vec2(1, 1);
                    var dOp = props != null && props.TryGetValue("opacity", out var ov) && ov.Kind == KeyformValueKind.Number ? ov.Number : 1;
                    var dOrder = props != null && props.TryGetValue("drawOrder", out var dov) && dov.Kind == KeyformValueKind.Number && !double.IsNaN(dov.Number) && !double.IsInfinity(dov.Number) ? dov.Number : 0;
                    var vd = props != null && props.TryGetValue("vertex_deltas", out var vdv) && vdv.Kind == KeyformValueKind.Vec2List ? vdv.Points : null;
                    var kfMul = props != null && props.TryGetValue("multiplyColor", out var mv) && mv.Kind == KeyformValueKind.Color4 ? mv.Color : Color4.DefaultMultiply;
                    var kfScr = props != null && props.TryGetValue("screenColor", out var scv) && scv.Kind == KeyformValueKind.Color4 ? scv.Color : Color4.DefaultScreen;

                    stepMap[n.Id] = new EvaluatedTransformStep
                    {
                        Type = "mesh",
                        Pivot = new Vec2(n.Position.X + n.Pivot.X * aw, n.Position.Y + n.Pivot.Y * ah),
                        Translation = dPos,
                        Rotation = n.Rotation + dRot,
                        Scale = new Vec2(n.Scale.X * dSc.X, n.Scale.Y * dSc.Y),
                        Opacity = n.Opacity * dOp,
                        DrawOrder = n.DrawOrder + dOrder,
                        VertexDeltas = vd,
                        MultiplyColor = new Color4(
                            Clamp01(n.MultiplyColor.R * kfMul.R),
                            Clamp01(n.MultiplyColor.G * kfMul.G),
                            Clamp01(n.MultiplyColor.B * kfMul.B),
                            Clamp01(n.MultiplyColor.A * kfMul.A)),
                        ScreenColor = new Color4(
                            Clamp01(n.ScreenColor.R + kfScr.R - n.ScreenColor.R * kfScr.R),
                            Clamp01(n.ScreenColor.G + kfScr.G - n.ScreenColor.G * kfScr.G),
                            Clamp01(n.ScreenColor.B + kfScr.B - n.ScreenColor.B * kfScr.B),
                            Clamp01(n.ScreenColor.A + kfScr.A - n.ScreenColor.A * kfScr.A))
                    };
                }
            }

            // Step 5: Mesh Generation & Sequential Parent-Chain Evaluation
            var meshes = new List<EvaluatedMesh>();
            foreach (var n in _project.Nodes)
            {
                if (n.Type != "mesh") continue;
                if (!_project.Assets.TryGetValue(n.AssetId, out var asset)) continue;
                var meshData = BuildMeshData(n, asset);
                var ownStep = stepMap[n.Id];

                var chain = new List<EvaluatedTransformStep>();
                var seen = new HashSet<string>(StringComparer.Ordinal) { n.Id };
                var cur = n.ParentId;
                while (cur != null && seen.Add(cur))
                {
                    if (!nodeMap.TryGetValue(cur, out var pn)) break;
                    if (stepMap.TryGetValue(cur, out var st)) chain.Add(st);
                    cur = pn.ParentId;
                }

                double opacityMul = 1;
                foreach (var st in chain)
                {
                    if (st.Type == "mesh") opacityMul *= st.Opacity;
                }

                double pivotLocalX = n.Pivot.X * meshData.Width;
                double pivotLocalY = n.Pivot.Y * meshData.Height;
                double ownRad = ownStep.Rotation * Math.PI / 180.0;
                double ownCos = Math.Cos(ownRad);
                double ownSin = Math.Sin(ownRad);
                double baseX = ownStep.Pivot.X + ownStep.Translation.X;
                double baseY = ownStep.Pivot.Y + ownStep.Translation.Y;

                var vxOut = new double[meshData.Vertices.Length];
                for (int i = 0, vi = 0; i < meshData.Vertices.Length; i += 2, vi++)
                {
                    var d = ownStep.VertexDeltas != null && vi < ownStep.VertexDeltas.Length ? ownStep.VertexDeltas[vi] : new Vec2(0, 0);
                    double rx = meshData.Vertices[i] + d.X;
                    double ry = meshData.Vertices[i + 1] + d.Y;
                    double lx = (rx - pivotLocalX) * ownStep.Scale.X;
                    double ly = (ry - pivotLocalY) * ownStep.Scale.Y;
                    double wx = baseX + lx * ownCos - ly * ownSin;
                    double wy = baseY + lx * ownSin + ly * ownCos;
                    if (chain.Count > 0)
                    {
                        var t = OpenRigDeformer.ApplyDeformerChain(new Vec2(wx, wy), chain);
                        wx = t.X;
                        wy = t.Y;
                    }
                    vxOut[i] = wx;
                    vxOut[i + 1] = wy;
                }

                var pivotCanvas = chain.Count > 0
                    ? OpenRigDeformer.ApplyDeformerChain(new Vec2(baseX, baseY), chain)
                    : new Vec2(baseX, baseY);

                meshes.Add(new EvaluatedMesh
                {
                    NodeId = n.Id,
                    DrawOrder = ownStep.DrawOrder,
                    Opacity = Clamp01(ownStep.Opacity * opacityMul),
                    Visible = n.Visible,
                    BlendMode = n.BlendMode,
                    MultiplyColor = ownStep.MultiplyColor,
                    ScreenColor = ownStep.ScreenColor,
                    PivotCanvas = pivotCanvas,
                    Bounds = ComputeBounds(vxOut),
                    Vertices = vxOut,
                    Uvs = meshData.Uvs,
                    Indices = meshData.Indices
                });
            }

            // Step 6: Glue Seam Constraint Pass & Stable drawOrder Sort
            if (_project.Glue.Count > 0)
            {
                var meshMap = meshes.ToDictionary(m => m.NodeId, StringComparer.Ordinal);
                var modified = new HashSet<EvaluatedMesh>();
                foreach (var g in _project.Glue)
                {
                    if (!g.Enabled || g.MeshAId == g.MeshBId) continue;
                    if (!meshMap.TryGetValue(g.MeshAId, out var mA) || !meshMap.TryGetValue(g.MeshBId, out var mB)) continue;
                    int countA = mA.Vertices.Length / 2;
                    int countB = mB.Vertices.Length / 2;
                    foreach (var pair in g.Pairs)
                    {
                        if (pair.IndexA < 0 || pair.IndexB < 0 || pair.IndexA >= countA || pair.IndexB >= countB) continue;
                        double w = Clamp01(g.Strength * pair.Weight);
                        if (w <= 0) continue;
                        int ia = pair.IndexA * 2, ib = pair.IndexB * 2;
                        double vAx = mA.Vertices[ia], vAy = mA.Vertices[ia + 1];
                        double vBx = mB.Vertices[ib], vBy = mB.Vertices[ib + 1];
                        double tx = vAx * (1 - g.Bias) + vBx * g.Bias;
                        double ty = vAy * (1 - g.Bias) + vBy * g.Bias;
                        mA.Vertices[ia] = vAx + (tx - vAx) * w;
                        mA.Vertices[ia + 1] = vAy + (ty - vAy) * w;
                        mB.Vertices[ib] = vBx + (tx - vBx) * w;
                        mB.Vertices[ib + 1] = vBy + (ty - vBy) * w;
                        modified.Add(mA);
                        modified.Add(mB);
                    }
                }
                foreach (var m in modified) m.Bounds = ComputeBounds(m.Vertices);
            }

            meshes = meshes.OrderBy(m => m.DrawOrder).ToList();

            return new EvaluatedFrame
            {
                Width = _project.CanvasWidth,
                Height = _project.CanvasHeight,
                Params = parameters,
                Meshes = meshes
            };
        }
    }
}
