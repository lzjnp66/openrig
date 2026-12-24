#if UNITY_5_3_OR_NEWER
using System.Collections.Generic;
using UnityEngine;
using OpenRig.Runtime.Core;

namespace OpenRig.Runtime.Unity
{
    public sealed class OpenRigUnityPlayer : MonoBehaviour
    {
        public TextAsset rigJsonAsset;
        public Material baseMaterial;
        public float pixelsPerUnit = 100f;
        public Dictionary<string, Texture2D> layerTextures = new();

        private OpenRigRuntime? _runtime;
        private readonly Dictionary<string, MeshRenderer> _renderers = new();
        private readonly Dictionary<string, Mesh> _meshes = new();
        private readonly Dictionary<string, double> _overrides = new();
        private MaterialPropertyBlock? _mpb;

        private static readonly int PropMultiplyColor = Shader.PropertyToID("_MultiplyColor");
        private static readonly int PropScreenColor = Shader.PropertyToID("_ScreenColor");
        private static readonly int PropOpacity = Shader.PropertyToID("_Opacity");
        private static readonly int PropMainTex = Shader.PropertyToID("_MainTex");

        private void Awake()
        {
            _mpb = new MaterialPropertyBlock();
            if (rigJsonAsset != null)
            {
                LoadProject(rigJsonAsset.text);
            }
        }

        public void LoadProject(string jsonText)
        {
            var project = OpenRigProject.FromJson(jsonText);
            _runtime = new OpenRigRuntime(project);
        }

        public void SetParameter(string paramId, double value)
        {
            _overrides[paramId] = value;
        }

        private void Update()
        {
            if (_runtime == null || _mpb == null || baseMaterial == null) return;
            var frame = _runtime.Step(Time.deltaTime, _overrides);
            float halfW = (float)frame.Width * 0.5f;
            float halfH = (float)frame.Height * 0.5f;

            for (int i = 0; i < frame.Meshes.Count; i++)
            {
                var em = frame.Meshes[i];
                if (!_meshes.TryGetValue(em.NodeId, out var mesh))
                {
                    mesh = new Mesh { name = em.NodeId };
                    mesh.MarkDynamic();
                    _meshes[em.NodeId] = mesh;

                    var go = new GameObject(em.NodeId);
                    go.transform.SetParent(transform, false);
                    var mf = go.AddComponent<MeshFilter>();
                    mf.sharedMesh = mesh;
                    var mr = go.AddComponent<MeshRenderer>();
                    mr.sharedMaterial = baseMaterial;
                    _renderers[em.NodeId] = mr;
                }

                int vCount = em.Vertices.Length / 2;
                var verts = new Vector3[vCount];
                var uvs = new Vector2[vCount];
                for (int v = 0; v < vCount; v++)
                {
                    verts[v] = new Vector3(
                        ((float)em.Vertices[v * 2] - halfW) / pixelsPerUnit,
                        (halfH - (float)em.Vertices[v * 2 + 1]) / pixelsPerUnit,
                        0f);
                    uvs[v] = new Vector2((float)em.Uvs[v * 2], 1f - (float)em.Uvs[v * 2 + 1]);
                }

                mesh.Clear();
                mesh.vertices = verts;
                mesh.uv = uvs;
                mesh.triangles = em.Indices;

                var renderer = _renderers[em.NodeId];
                renderer.enabled = em.Visible && em.Opacity > 0.001;
                renderer.sortingOrder = Mathf.RoundToInt((float)em.DrawOrder);
                renderer.GetPropertyBlock(_mpb);
                _mpb.SetColor(PropMultiplyColor, new Color((float)em.MultiplyColor.R, (float)em.MultiplyColor.G, (float)em.MultiplyColor.B, (float)em.MultiplyColor.A));
                _mpb.SetColor(PropScreenColor, new Color((float)em.ScreenColor.R, (float)em.ScreenColor.G, (float)em.ScreenColor.B, (float)em.ScreenColor.A));
                _mpb.SetFloat(PropOpacity, (float)em.Opacity);
                if (layerTextures.TryGetValue(em.NodeId, out var tex))
                {
                    _mpb.SetTexture(PropMainTex, tex);
                }
                renderer.SetPropertyBlock(_mpb);
            }
        }
    }
}
#endif
