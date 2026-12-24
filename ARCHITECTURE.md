# OpenRig Architecture (v0.4 / M6)

## Layered Monorepo

```text
packages/
├── spec/            # Unified OpenRig IR schema v0.4.0 (Zod), v0.1–v0.3->v0.4 migration, 31 atomic SceneOps & validation
├── core/            # Pure TS evaluation runtime (Grid & Contour Delaunay Mesh, N-D Keyform, 3D+ corner synth, curves,
│                    # Deformer chain, Physics, Glue solver, canvasToWarpLocal/canvasToMeshLocal, demo-raw & demo)
├── modifiers/       # Pluggable Smart Modifiers: breath, blink, hair_sway, head_parallax, lip_sync (compile + bake parity)
├── renderer-webgl/  # WebGL2 premultiplied-alpha + tint + MaxRects atlas + batching + FBO mask renderer,
│                    # decoupled ParameterDriver layer, side-effect-free player-core, headless snapshot & exporter
├── player/          # Zero-runtime-dependency, tree-shakeable @openrig/player embedded WebGL2 SDK (+ /drivers)
├── importers/       # Pure JS PSD & auto-trimming PNG-folder importers, labeled overview, Node-free EN/ZH/JP auto-rig,
│                    # and optional single-image AI segmentation plugin interface (/segmentation)
├── cli/             # `openrig` CLI (10 commands) & local `studio` server (HTTP API + WS `/ws` live reload)
├── mcp/             # Stdio MCP server exposing 14 orthogonal agent tools
└── editor/          # React + Vite + Tailwind + Zustand standalone & live-sync studio workbench
runtimes/
├── rust/            # Pure std Rust native evaluator implementing the 6-step Evaluation Pipeline + parity CLI/test
├── unity/           # UPM package: pure C# evaluator (net8.0 ParityRunner) + Unity MonoBehaviour & HLSL shader
├── godot/           # Godot 4 GDScript addon + premultiplied-alpha gdshader + headless parity_runner.gd
└── parity/          # Procedural standard-rig fixture, golden_frames.json, golden_contact_sheet.png & Vitest parity suite
skills/
└── openrig-artist/  # Standard Agent SOP (SKILL.md)
```

## Evaluation Pipeline

Each frame in `RigRuntime.step(dt, overrides, autoAnimate)` (and native Rust / Unity C# / Godot 4 runtimes for baked IR) executes deterministically:

1. **Modifier Compilation**: Enabled Smart Modifiers (`breath`, `blink`, `hair_sway`, `head_parallax`, `lip_sync`) compile into virtual parameters, deformers, keyforms, and physics rigs layered alongside native project definitions.
2. **Parameter Assembly**: Start from parameter defaults, apply optional idle oscillators (`ParamBreath`, `ParamEyeLOpen`/`ParamEyeROpen`), then apply explicit pose overrides.
3. **Physics Step**: Fixed-timestep (`1/120s`, clamped `dt <= 0.1s`) second-order spring-damper pendulums integrate velocity & wind gusts into output parameters.
4. **Keyform Evaluation**: Group bindings by `(targetId, property, sortedAxes)` and perform recursive N-D multilinear interpolation with easing curves (`linear`, `ease_in`, `ease_out`, `ease_in_out`, `step`, cubic-bezier) and closest-coordinate fallback on sparse grids (complemented offline by `buildCornerSynthesisOps` for 2D/3D+ corner completion). Independent axis signatures compose per property (`multiplyColor` multiplicative, `screenColor` `a + b - a*b`).
5. **Mesh Generation & Sequential Parent-Chain Evaluation**: Generate cached grid or alpha-contour Delaunay meshes, apply local `vertex_deltas`, then walk each mesh and warp cage's ancestor chain (`MeshNode`, `RotationDeformer`, and `M×N WarpDeformer` bilinear/clamped Catmull-Rom bicubic) sequentially from nearest parent to root.
6. **Glue Seam Constraint Pass & Draw Sorting**: For each enabled `GlueConstraint`, blend paired vertices `(indexA, indexB)` between `meshA` and `meshB` using `bias` and `strength * pair.weight`, recompute bounds on modified meshes, and emit `EvaluatedFrame` stably sorted by dynamic `drawOrder`.

## Milestone Capabilities Status (M0–M6)

| Capability | Status | Mount Point / Implementation |
| :--- | :--- | :--- |
| Auto contour CDT triangulation, Glue, Lip-sync, Auto-rig | **Shipped (v0.2)** | `@openrig/core`, `@openrig/modifiers`, `@openrig/importers/auto-rig` |
| `--single-file` export, Vite subpath `base`, CI/Pages | **Shipped (M0)** | `@openrig/renderer-webgl`, `@openrig/cli`, `.github/workflows/` |
| Real-time `ParameterDriver` & browser-lazy tracking | **Shipped (M1)** | `@openrig/renderer-webgl/drivers` (core/modifiers stay zero-DOM/zero-ML) |
| Group-scoped PSD clipping & 11 standard parameters | **Shipped (M2)** | `@openrig/importers/psd-common`, Node + browser PSD parity, EN/ZH/JP auto-rig |
| `vertex_deltas` / `drawOrder`, 3D+ synthesis & curves | **Shipped (M3)** | `@openrig/spec` (`0.3.0`), `evaluateCurve`, Boolean lattice `buildCornerSynthesisOps` |
| Tint shaders & MaxRects texture atlas batching | **Shipped (M4)** | `@openrig/spec` (`0.4.0`), `FRAG_MESH_SRC`, `packages/renderer-webgl/src/atlas.ts` |
| Studio vertex/curve/tint editing & 14-tool MCP/Skill loop | **Shipped (M5)** | `@openrig/editor`, `@openrig/mcp`, `skills/openrig-artist/SKILL.md` |
| Single-image AI segmentation plugin interface | **Shipped (M6)** | `packages/importers/src/segmentation.ts` (`@openrig/importers/segmentation`) |
| `@openrig/player` zero-dep embedded npm SDK | **Shipped (M6)** | `packages/player/` (`@openrig/player` & `@openrig/player/drivers`) |
| Native Rust / Unity C# / Godot 4 runtimes + golden parity | **Shipped (M6)** | `runtimes/{rust,unity,godot,parity}/` |
