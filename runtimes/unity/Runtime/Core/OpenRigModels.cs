using System;
using System.Collections.Generic;
using System.Text.Json;

namespace OpenRig.Runtime.Core
{
    public readonly struct Vec2
    {
        public readonly double X;
        public readonly double Y;
        public Vec2(double x, double y) { X = x; Y = y; }
    }

    public readonly struct Color4
    {
        public readonly double R;
        public readonly double G;
        public readonly double B;
        public readonly double A;
        public Color4(double r, double g, double b, double a) { R = r; G = g; B = b; A = a; }

        public double this[int i] => i switch { 0 => R, 1 => G, 2 => B, _ => A };

        public static readonly Color4 DefaultMultiply = new(1, 1, 1, 1);
        public static readonly Color4 DefaultScreen = new(0, 0, 0, 0);
    }

    public sealed class AssetDef
    {
        public string Path { get; set; } = "";
        public double Width { get; set; }
        public double Height { get; set; }
    }

    public sealed class ParameterDef
    {
        public string Id { get; set; } = "";
        public double Min { get; set; }
        public double Max { get; set; }
        public double Default { get; set; }
    }

    public sealed class MeshSpec
    {
        public string Kind { get; set; } = "grid";
        public int Cols { get; set; } = 4;
        public int Rows { get; set; } = 4;
        public double[] Vertices { get; set; } = Array.Empty<double>();
        public double[] Uvs { get; set; } = Array.Empty<double>();
        public int[] Triangles { get; set; } = Array.Empty<int>();
    }

    public sealed class ClipRef
    {
        public List<string> TargetIds { get; set; } = new();
        public bool Inverted { get; set; }
    }

    public sealed class WarpBounds
    {
        public double X { get; set; }
        public double Y { get; set; }
        public double Width { get; set; }
        public double Height { get; set; }
    }

    public sealed class SceneNode
    {
        public string Id { get; set; } = "";
        public string Type { get; set; } = "mesh";
        public string Name { get; set; } = "";
        public string? ParentId { get; set; }
        public string AssetId { get; set; } = "";
        public Vec2 Position { get; set; }
        public Vec2 Pivot { get; set; } = new(0.5, 0.5);
        public double Rotation { get; set; }
        public Vec2 Scale { get; set; } = new(1, 1);
        public double DrawOrder { get; set; }
        public double Opacity { get; set; } = 1;
        public bool Visible { get; set; } = true;
        public string BlendMode { get; set; } = "normal";
        public Color4 MultiplyColor { get; set; } = Color4.DefaultMultiply;
        public Color4 ScreenColor { get; set; } = Color4.DefaultScreen;
        public ClipRef? ClipTo { get; set; }
        public MeshSpec MeshSpec { get; set; } = new();

        public WarpBounds Bounds { get; set; } = new();
        public int Cols { get; set; }
        public int Rows { get; set; }
        public string Interpolation { get; set; } = "bilinear";
        public Vec2[] ControlPoints { get; set; } = Array.Empty<Vec2>();
    }

    public enum CurveKind
    {
        Linear,
        EaseIn,
        EaseOut,
        EaseInOut,
        Step,
        CubicBezier
    }

    public sealed class KeyformCurve
    {
        public CurveKind Kind { get; set; } = CurveKind.Linear;
        public double X1 { get; set; }
        public double Y1 { get; set; }
        public double X2 { get; set; }
        public double Y2 { get; set; }
    }

    public enum KeyformValueKind
    {
        Number,
        Vec2,
        Color4,
        Vec2List
    }

    public sealed class KeyformValue
    {
        public KeyformValueKind Kind { get; set; }
        public double Number { get; set; }
        public Vec2 Vec { get; set; }
        public Color4 Color { get; set; }
        public Vec2[] Points { get; set; } = Array.Empty<Vec2>();

        public KeyformValue Clone()
        {
            return Kind switch
            {
                KeyformValueKind.Number => new KeyformValue { Kind = Kind, Number = Number },
                KeyformValueKind.Vec2 => new KeyformValue { Kind = Kind, Vec = Vec },
                KeyformValueKind.Color4 => new KeyformValue { Kind = Kind, Color = Color },
                _ => new KeyformValue { Kind = Kind, Points = (Vec2[])Points.Clone() }
            };
        }
    }

    public sealed class KeyformBinding
    {
        public string Id { get; set; } = "";
        public string TargetId { get; set; } = "";
        public string Property { get; set; } = "";
        public Dictionary<string, double> Coords { get; set; } = new(StringComparer.Ordinal);
        public KeyformValue Value { get; set; } = new();
        public KeyformCurve? Curve { get; set; }
    }

    public sealed class PhysicsRigDef
    {
        public string Id { get; set; } = "";
        public bool Enabled { get; set; } = true;
        public string InputParamId { get; set; } = "";
        public string OutputParamId { get; set; } = "";
        public double Stiffness { get; set; } = 28;
        public double Damping { get; set; } = 4.5;
        public double Gravity { get; set; }
        public double WindAmplitude { get; set; } = 0.2;
        public double WindFrequency { get; set; } = 0.45;
        public double Scale { get; set; } = 1;
    }

    public sealed class GluePair
    {
        public int IndexA { get; set; }
        public int IndexB { get; set; }
        public double Weight { get; set; } = 1;
    }

    public sealed class GlueConstraint
    {
        public string Id { get; set; } = "";
        public bool Enabled { get; set; } = true;
        public string MeshAId { get; set; } = "";
        public string MeshBId { get; set; } = "";
        public double Bias { get; set; } = 0.5;
        public double Strength { get; set; } = 1;
        public List<GluePair> Pairs { get; set; } = new();
    }

    public struct BoundsRect
    {
        public double X;
        public double Y;
        public double Width;
        public double Height;
    }

    public sealed class EvaluatedMesh
    {
        public string NodeId { get; set; } = "";
        public double DrawOrder { get; set; }
        public double Opacity { get; set; }
        public bool Visible { get; set; }
        public string BlendMode { get; set; } = "normal";
        public Color4 MultiplyColor { get; set; } = Color4.DefaultMultiply;
        public Color4 ScreenColor { get; set; } = Color4.DefaultScreen;
        public Vec2 PivotCanvas { get; set; }
        public BoundsRect Bounds { get; set; }
        public double[] Vertices { get; set; } = Array.Empty<double>();
        public double[] Uvs { get; set; } = Array.Empty<double>();
        public int[] Indices { get; set; } = Array.Empty<int>();
    }

    public sealed class EvaluatedFrame
    {
        public double Width { get; set; }
        public double Height { get; set; }
        public Dictionary<string, double> Params { get; set; } = new(StringComparer.Ordinal);
        public List<EvaluatedMesh> Meshes { get; set; } = new();
    }

    public sealed class OpenRigProject
    {
        public string SchemaVersion { get; set; } = "0.4.0";
        public double CanvasWidth { get; set; }
        public double CanvasHeight { get; set; }
        public Dictionary<string, AssetDef> Assets { get; set; } = new(StringComparer.Ordinal);
        public List<ParameterDef> Parameters { get; set; } = new();
        public List<SceneNode> Nodes { get; set; } = new();
        public List<KeyformBinding> Keyforms { get; set; } = new();
        public List<PhysicsRigDef> Physics { get; set; } = new();
        public List<GlueConstraint> Glue { get; set; } = new();

        public static OpenRigProject FromJson(string jsonText)
        {
            using var doc = JsonDocument.Parse(jsonText);
            var root = doc.RootElement;
            var project = new OpenRigProject
            {
                SchemaVersion = root.GetProperty("schemaVersion").GetString() ?? "0.4.0",
                CanvasWidth = root.GetProperty("meta").GetProperty("canvas").GetProperty("width").GetDouble(),
                CanvasHeight = root.GetProperty("meta").GetProperty("canvas").GetProperty("height").GetDouble()
            };

            if (root.TryGetProperty("assets", out var assetsEl))
            {
                foreach (var prop in assetsEl.EnumerateObject())
                {
                    project.Assets[prop.Name] = new AssetDef
                    {
                        Path = prop.Value.GetProperty("path").GetString() ?? "",
                        Width = prop.Value.GetProperty("width").GetDouble(),
                        Height = prop.Value.GetProperty("height").GetDouble()
                    };
                }
            }

            if (root.TryGetProperty("parameters", out var paramsEl))
            {
                foreach (var el in paramsEl.EnumerateArray())
                {
                    project.Parameters.Add(new ParameterDef
                    {
                        Id = el.GetProperty("id").GetString() ?? "",
                        Min = el.GetProperty("min").GetDouble(),
                        Max = el.GetProperty("max").GetDouble(),
                        Default = el.GetProperty("default").GetDouble()
                    });
                }
            }

            if (root.TryGetProperty("nodes", out var nodesEl))
            {
                foreach (var el in nodesEl.EnumerateArray())
                {
                    var type = el.GetProperty("type").GetString() ?? "mesh";
                    var node = new SceneNode
                    {
                        Id = el.GetProperty("id").GetString() ?? "",
                        Type = type,
                        Name = el.GetProperty("name").GetString() ?? "",
                        ParentId = el.TryGetProperty("parentId", out var pid) && pid.ValueKind == JsonValueKind.String ? pid.GetString() : null
                    };
                    if (type == "mesh")
                    {
                        node.AssetId = el.GetProperty("assetId").GetString() ?? "";
                        node.Position = ReadVec2(el.GetProperty("position"));
                        node.Pivot = ReadVec2(el.GetProperty("pivot"));
                        node.Rotation = GetOptDouble(el, "rotation", 0);
                        node.Scale = el.TryGetProperty("scale", out var sc) ? ReadVec2(sc) : new Vec2(1, 1);
                        node.DrawOrder = GetOptDouble(el, "drawOrder", 0);
                        node.Opacity = GetOptDouble(el, "opacity", 1);
                        node.Visible = GetOptBool(el, "visible", true);
                        node.BlendMode = GetOptString(el, "blendMode", "normal");
                        node.MultiplyColor = el.TryGetProperty("multiplyColor", out var mc) ? ReadColor4(mc) : Color4.DefaultMultiply;
                        node.ScreenColor = el.TryGetProperty("screenColor", out var scc) ? ReadColor4(scc) : Color4.DefaultScreen;
                        if (el.TryGetProperty("clipTo", out var clip) && clip.ValueKind == JsonValueKind.Object)
                        {
                            var cref = new ClipRef { Inverted = GetOptBool(clip, "inverted", false) };
                            if (clip.TryGetProperty("targetIds", out var tids))
                            {
                                foreach (var t in tids.EnumerateArray())
                                {
                                    if (t.GetString() is string ts) cref.TargetIds.Add(ts);
                                }
                            }
                            node.ClipTo = cref;
                        }
                        var ms = el.GetProperty("meshSpec");
                        var kind = ms.GetProperty("kind").GetString() ?? "grid";
                        if (kind == "custom")
                        {
                            node.MeshSpec = new MeshSpec
                            {
                                Kind = "custom",
                                Vertices = ReadDoubleArray(ms.GetProperty("vertices")),
                                Uvs = ReadDoubleArray(ms.GetProperty("uvs")),
                                Triangles = ReadIntArray(ms.GetProperty("triangles"))
                            };
                        }
                        else
                        {
                            node.MeshSpec = new MeshSpec
                            {
                                Kind = "grid",
                                Cols = (int)GetOptDouble(ms, "cols", 4),
                                Rows = (int)GetOptDouble(ms, "rows", 4)
                            };
                        }
                    }
                    else if (type == "rotation_deformer")
                    {
                        node.Position = ReadVec2(el.GetProperty("position"));
                        node.Rotation = GetOptDouble(el, "rotation", 0);
                        node.Scale = el.TryGetProperty("scale", out var sc) ? ReadVec2(sc) : new Vec2(1, 1);
                    }
                    else if (type == "warp_deformer")
                    {
                        var b = el.GetProperty("bounds");
                        node.Bounds = new WarpBounds
                        {
                            X = b.GetProperty("x").GetDouble(),
                            Y = b.GetProperty("y").GetDouble(),
                            Width = b.GetProperty("width").GetDouble(),
                            Height = b.GetProperty("height").GetDouble()
                        };
                        node.Cols = el.GetProperty("cols").GetInt32();
                        node.Rows = el.GetProperty("rows").GetInt32();
                        node.Interpolation = GetOptString(el, "interpolation", "bilinear");
                        var cps = el.GetProperty("controlPoints");
                        var arr = new List<Vec2>();
                        foreach (var p in cps.EnumerateArray()) arr.Add(ReadVec2(p));
                        node.ControlPoints = arr.ToArray();
                    }
                    project.Nodes.Add(node);
                }
            }

            if (root.TryGetProperty("keyforms", out var kfsEl))
            {
                foreach (var el in kfsEl.EnumerateArray())
                {
                    var prop = el.GetProperty("property").GetString() ?? "";
                    var kf = new KeyformBinding
                    {
                        Id = el.GetProperty("id").GetString() ?? "",
                        TargetId = el.GetProperty("targetId").GetString() ?? "",
                        Property = prop,
                        Value = ReadKeyformValue(prop, el.GetProperty("value")),
                        Curve = el.TryGetProperty("curve", out var cv) ? ReadCurve(cv) : null
                    };
                    foreach (var cp in el.GetProperty("coords").EnumerateObject())
                    {
                        kf.Coords[cp.Name] = cp.Value.GetDouble();
                    }
                    project.Keyforms.Add(kf);
                }
            }

            if (root.TryGetProperty("physics", out var physEl))
            {
                foreach (var el in physEl.EnumerateArray())
                {
                    project.Physics.Add(new PhysicsRigDef
                    {
                        Id = el.GetProperty("id").GetString() ?? "",
                        Enabled = GetOptBool(el, "enabled", true),
                        InputParamId = el.GetProperty("inputParamId").GetString() ?? "",
                        OutputParamId = el.GetProperty("outputParamId").GetString() ?? "",
                        Stiffness = GetOptDouble(el, "stiffness", 28),
                        Damping = GetOptDouble(el, "damping", 4.5),
                        Gravity = GetOptDouble(el, "gravity", 0),
                        WindAmplitude = GetOptDouble(el, "windAmplitude", 0.2),
                        WindFrequency = GetOptDouble(el, "windFrequency", 0.45),
                        Scale = GetOptDouble(el, "scale", 1)
                    });
                }
            }

            if (root.TryGetProperty("glue", out var glueEl))
            {
                foreach (var el in glueEl.EnumerateArray())
                {
                    var g = new GlueConstraint
                    {
                        Id = el.GetProperty("id").GetString() ?? "",
                        Enabled = GetOptBool(el, "enabled", true),
                        MeshAId = el.GetProperty("meshAId").GetString() ?? "",
                        MeshBId = el.GetProperty("meshBId").GetString() ?? "",
                        Bias = GetOptDouble(el, "bias", 0.5),
                        Strength = GetOptDouble(el, "strength", 1)
                    };
                    if (el.TryGetProperty("pairs", out var pairsEl))
                    {
                        foreach (var pel in pairsEl.EnumerateArray())
                        {
                            g.Pairs.Add(new GluePair
                            {
                                IndexA = pel.GetProperty("indexA").GetInt32(),
                                IndexB = pel.GetProperty("indexB").GetInt32(),
                                Weight = GetOptDouble(pel, "weight", 1)
                            });
                        }
                    }
                    project.Glue.Add(g);
                }
            }

            return project;
        }

        private static Vec2 ReadVec2(JsonElement el) => new(el[0].GetDouble(), el[1].GetDouble());
        private static Color4 ReadColor4(JsonElement el) => new(el[0].GetDouble(), el[1].GetDouble(), el[2].GetDouble(), el[3].GetDouble());
        private static double GetOptDouble(JsonElement el, string key, double def) => el.TryGetProperty(key, out var v) ? v.GetDouble() : def;
        private static bool GetOptBool(JsonElement el, string key, bool def) => el.TryGetProperty(key, out var v) ? v.GetBoolean() : def;
        private static string GetOptString(JsonElement el, string key, string def) => el.TryGetProperty(key, out var v) ? (v.GetString() ?? def) : def;

        private static double[] ReadDoubleArray(JsonElement el)
        {
            var arr = new double[el.GetArrayLength()];
            int i = 0;
            foreach (var item in el.EnumerateArray()) arr[i++] = item.GetDouble();
            return arr;
        }

        private static int[] ReadIntArray(JsonElement el)
        {
            var arr = new int[el.GetArrayLength()];
            int i = 0;
            foreach (var item in el.EnumerateArray()) arr[i++] = item.GetInt32();
            return arr;
        }

        private static KeyformCurve ReadCurve(JsonElement el)
        {
            if (el.ValueKind == JsonValueKind.String)
            {
                return el.GetString() switch
                {
                    "ease_in" => new KeyformCurve { Kind = CurveKind.EaseIn },
                    "ease_out" => new KeyformCurve { Kind = CurveKind.EaseOut },
                    "ease_in_out" => new KeyformCurve { Kind = CurveKind.EaseInOut },
                    "step" => new KeyformCurve { Kind = CurveKind.Step },
                    _ => new KeyformCurve { Kind = CurveKind.Linear }
                };
            }
            return new KeyformCurve
            {
                Kind = CurveKind.CubicBezier,
                X1 = el[0].GetDouble(),
                Y1 = el[1].GetDouble(),
                X2 = el[2].GetDouble(),
                Y2 = el[3].GetDouble()
            };
        }

        private static KeyformValue ReadKeyformValue(string property, JsonElement el)
        {
            if (el.ValueKind == JsonValueKind.Number)
                return new KeyformValue { Kind = KeyformValueKind.Number, Number = el.GetDouble() };
            if (property is "warp_deltas" or "vertex_deltas")
            {
                var pts = new Vec2[el.GetArrayLength()];
                int i = 0;
                foreach (var item in el.EnumerateArray()) pts[i++] = ReadVec2(item);
                return new KeyformValue { Kind = KeyformValueKind.Vec2List, Points = pts };
            }
            if (property is "multiplyColor" or "screenColor")
                return new KeyformValue { Kind = KeyformValueKind.Color4, Color = ReadColor4(el) };
            if (el.GetArrayLength() == 2 && el[0].ValueKind == JsonValueKind.Number)
                return new KeyformValue { Kind = KeyformValueKind.Vec2, Vec = ReadVec2(el) };
            if (el.GetArrayLength() == 4 && el[0].ValueKind == JsonValueKind.Number)
                return new KeyformValue { Kind = KeyformValueKind.Color4, Color = ReadColor4(el) };
            var list = new Vec2[el.GetArrayLength()];
            int idx = 0;
            foreach (var item in el.EnumerateArray()) list[idx++] = ReadVec2(item);
            return new KeyformValue { Kind = KeyformValueKind.Vec2List, Points = list };
        }
    }
}
