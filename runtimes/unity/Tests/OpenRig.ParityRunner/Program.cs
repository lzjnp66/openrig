using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using OpenRig.Runtime.Core;

internal static class Program
{
    private static int Main(string[] args)
    {
        string baseDir = AppContext.BaseDirectory;
        string rigPath = args.Length >= 1
            ? args[0]
            : Path.GetFullPath(Path.Combine(baseDir, "../../../../../parity/fixtures/standard-rig/rig.json"));
        string goldenPath = args.Length >= 2
            ? args[1]
            : Path.GetFullPath(Path.Combine(baseDir, "../../../../../parity/fixtures/golden_frames.json"));

        var project = OpenRigProject.FromJson(File.ReadAllText(rigPath));
        using var goldenDoc = JsonDocument.Parse(File.ReadAllText(goldenPath));
        var frames = goldenDoc.RootElement.GetProperty("frames");

        var rt = new OpenRigRuntime(project);
        double maxVtxErr = 0;
        double maxAttrErr = 0;
        int poseCount = 0;

        foreach (var f in frames.EnumerateArray())
        {
            poseCount++;
            string pose = f.GetProperty("pose").GetString() ?? "";
            double dt = f.GetProperty("dt").GetDouble();
            int steps = f.GetProperty("steps").GetInt32();
            var overrides = new Dictionary<string, double>(StringComparer.Ordinal);
            foreach (var prop in f.GetProperty("overrides").EnumerateObject())
            {
                overrides[prop.Name] = prop.Value.GetDouble();
            }

            rt.ResetPhysics();
            EvaluatedFrame eval = null!;
            for (int s = 0; s < steps; s++)
            {
                eval = rt.Step(dt, overrides);
            }

            var expMeshes = f.GetProperty("meshes");
            if (eval.Meshes.Count != expMeshes.GetArrayLength())
            {
                Console.Error.WriteLine($"PARITY FAILED: pose {pose} mesh count mismatch");
                return 1;
            }

            int mi = 0;
            foreach (var em in expMeshes.EnumerateArray())
            {
                var am = eval.Meshes[mi++];
                string expId = em.GetProperty("nodeId").GetString() ?? "";
                if (am.NodeId != expId)
                {
                    Console.Error.WriteLine($"PARITY FAILED: pose {pose} mesh order expected {expId} got {am.NodeId}");
                    return 1;
                }
                maxAttrErr = Math.Max(maxAttrErr, Math.Abs(am.DrawOrder - em.GetProperty("drawOrder").GetDouble()));
                maxAttrErr = Math.Max(maxAttrErr, Math.Abs(am.Opacity - em.GetProperty("opacity").GetDouble()));

                var mc = em.GetProperty("multiplyColor");
                var sc = em.GetProperty("screenColor");
                for (int c = 0; c < 4; c++)
                {
                    maxAttrErr = Math.Max(maxAttrErr, Math.Abs(am.MultiplyColor[c] - mc[c].GetDouble()));
                    maxAttrErr = Math.Max(maxAttrErr, Math.Abs(am.ScreenColor[c] - sc[c].GetDouble()));
                }

                var pv = em.GetProperty("pivotCanvas");
                maxVtxErr = Math.Max(maxVtxErr, Math.Abs(am.PivotCanvas.X - pv[0].GetDouble()));
                maxVtxErr = Math.Max(maxVtxErr, Math.Abs(am.PivotCanvas.Y - pv[1].GetDouble()));

                var b = em.GetProperty("bounds");
                maxVtxErr = Math.Max(maxVtxErr, Math.Abs(am.Bounds.X - b.GetProperty("x").GetDouble()));
                maxVtxErr = Math.Max(maxVtxErr, Math.Abs(am.Bounds.Y - b.GetProperty("y").GetDouble()));
                maxVtxErr = Math.Max(maxVtxErr, Math.Abs(am.Bounds.Width - b.GetProperty("width").GetDouble()));
                maxVtxErr = Math.Max(maxVtxErr, Math.Abs(am.Bounds.Height - b.GetProperty("height").GetDouble()));

                var vs = em.GetProperty("vertices");
                if (am.Vertices.Length != vs.GetArrayLength())
                {
                    Console.Error.WriteLine($"PARITY FAILED: pose {pose} mesh {expId} vertex len mismatch");
                    return 1;
                }
                int vi = 0;
                foreach (var ev in vs.EnumerateArray())
                {
                    maxVtxErr = Math.Max(maxVtxErr, Math.Abs(am.Vertices[vi++] - ev.GetDouble()));
                }
            }
        }

        if (maxVtxErr >= 1e-3 || maxAttrErr >= 1e-4)
        {
            Console.Error.WriteLine($"PARITY FAILED: maxVertexErr={maxVtxErr:E6} maxAttrErr={maxAttrErr:E6}");
            return 1;
        }

        Console.WriteLine($"PARITY OK poses={poseCount} maxVertexErr={maxVtxErr:E6} maxAttrErr={maxAttrErr:E6}");
        return 0;
    }
}
