# OpenRig Architecture (v0.2)

## Layered Monorepo

```text
packages/
├── spec/            # Unified OpenRig IR schema v0.2 (Zod), v0.1->v0.2 migration, 30 atomic SceneOps & validation
├── core/            # Pure TS evaluation runtime (Grid & Contour Delaunay Mesh, N-D Keyform & 2D corner synth,
│                    # Deformer chain, Physics, Glue solver, Node-free demo-raw + pngjs demo generator)
├── modifiers/       # Pluggable Smart Modifiers: breath, blink, hair_sway, head_parallax, lip_sync (compile + bake parity)
├── renderer-webgl/  # WebGL2 premultiplied-alpha + FBO mask renderer, cross-platform headless snapshot & player exporter
├── importers/       # Pure JS PSD & auto-trimming PNG-folder importers, labeled overview, Node-free bilingual auto-rig
├── cli/             # `openrig` CLI (10 commands) & local `studio` server (HTTP API + WS `/ws` live reload)
├── mcp/             # Stdio MCP server exposing 10 orthogonal agent tools
└── editor/          # React + Vite + Tailwind + Zustand standalone & live-sync studio workbench
skills/
└── openrig-artist/  # Standard Agent SOP (SKILL.md)
```

## Evaluation Pipeline

Each frame in `RigRuntime.step(dt, overrides, autoAnimate)` executes deterministically:

1. **Modifier Compilation**: Enabled Smart Modifiers (`breath`, `blink`, `hair_sway`, `head_parallax`, `lip_sync`) compile into virtual parameters, deformers, keyforms, and physics rigs layered alongside native project definitions.
2. **Parameter Assembly**: Start from parameter defaults, apply optional idle oscillators (`ParamBreath`, `ParamEyeLOpen`/`ParamEyeROpen`), then apply explicit pose overrides.
3. **Physics Step**: Fixed-timestep (`1/120s`, clamped `dt <= 0.1s`) second-order spring-damper pendulums integrate velocity & wind gusts into output parameters.
4. **Keyform Evaluation**: Group bindings by `(targetId, property)` and perform recursive N-D multilinear interpolation over `coords: Record<paramId, number>` with closest-coordinate fallback on sparse/incomplete grids (complemented offline by `buildCornerSynthesisOps` for 2D corner completion).
5. **Mesh Generation & Sequential Parent-Chain Evaluation**: Generate cached grid or alpha-contour Delaunay meshes (`generateContourMeshFromRgba`), then walk each mesh and warp cage's ancestor chain (`MeshNode`, `RotationDeformer` with `translation`, and `M×N WarpDeformer` bilinear/Catmull-Rom bicubic) sequentially from nearest parent to root. (`debugWarps` walks the same chain; `canvasToWarpLocal` inverts it analytically for `MeshNode`/`RotationDeformer` and via bounded Newton-Raphson for `WarpDeformer`.)
6. **Glue Seam Constraint Pass & Draw Sorting**: For each enabled `GlueConstraint` in `project.glue ?? []`, blend paired vertices `(indexA, indexB)` between `meshA` and `meshB` using `bias` and `strength * pair.weight`, recompute bounds on modified meshes, and emit `EvaluatedFrame` sorted by `drawOrder`.

## Evolution Slots (v0.1 → v0.2 → Full Live2D)

| Capability | Status (v0.2) | Mount Point / Implementation |
| :--- | :--- | :--- |
| Auto contour CDT triangulation | **Shipped (v0.2)** | `generateContourMeshFromRgba` in `@openrig/core` + `"custom"` `contourParams` in `@openrig/spec` |
| 2D corner synthesis & sparse grid fallback | **Shipped (v0.2)** | `buildCornerSynthesisOps` & closest-axis fallback in `@openrig/core` interpolator + `rig_synthesize_corners` MCP tool |
| Glue seam constraints | **Shipped (v0.2)** | `GlueConstraint` in `@openrig/spec` + solver pass & `createAutoGluePairs` in `RigRuntime` (`@openrig/core`) |
| Lip-sync semantic modifier | **Shipped (v0.2)** | `LipSyncModifier` in `@openrig/spec` & `lipSyncModifierPlugin` in `@openrig/modifiers` |
| Heuristic bilingual auto-rigging | **Shipped (v0.2)** | `inferSemanticRole` & `suggestAutoRigOps` in `@openrig/importers/auto-rig` + `rig_auto_setup` / `--auto-rig` |
| Single-image / AI auto-segmentation | Future Slot | Add segmentation plugin inside `@openrig/importers` |
| 3D+ corner synthesis / non-linear keyform curves | Future Slot | Extend `@openrig/core` interpolator & `@openrig/spec` |
| Native Unity / Godot / Rust runtimes | Future Slot | Implement against `@openrig/spec` v0.2 + golden contact-sheet parity tests |
