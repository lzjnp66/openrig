# OpenRig Architecture

## Layered Monorepo

```text
packages/
├── spec/            # Unified OpenRig IR schema (Zod), atomic SceneOp transactions & diagnostics
├── core/            # Pure TS evaluation runtime (Mesh, N-D Keyform, Deformer tree, Physics, Demo generator)
├── modifiers/       # Pluggable Smart Modifiers (compile + bake parity)
├── renderer-webgl/  # WebGL2 premultiplied-alpha + FBO mask renderer, headless snapshot & player exporter
├── importers/       # Pure JS PSD & PNG-folder importers + labeled overview generator for vision agents
├── cli/             # `openrig` CLI & local `studio` server (HTTP + WS live reload)
├── mcp/             # Stdio MCP server exposing 8 orthogonal agent tools
└── editor/          # React + Vite + Tailwind + Zustand studio workbench
skills/
└── openrig-artist/  # Standard Agent SOP (SKILL.md)
```

## Evaluation Pipeline

Each frame in `RigRuntime.step(dt, overrides, autoAnimate)` executes deterministically:

1. **Modifier Compilation**: Enabled Smart Modifiers compile into virtual parameters, deformers, keyforms, and physics rigs layered alongside native project definitions.
2. **Parameter Assembly**: Start from parameter defaults, apply optional idle oscillators (breath/blink), then apply explicit pose overrides.
3. **Physics Step**: Fixed-timestep (`1/120s`, clamped `dt <= 0.1s`) second-order spring-damper pendulums integrate velocity & wind gusts into output parameters.
4. **Keyform Evaluation**: Group bindings by `(targetId, property)` and perform recursive N-D multilinear interpolation over `coords: Record<paramId, number>`.
5. **Deformer Tree & Mesh Evaluation**: Walk ancestor deformers (`RotationDeformer` affine matrices and `M×N WarpDeformer` bilinear/Catmull-Rom grids) from nearest parent to root and emit `EvaluatedFrame` sorted by `drawOrder`.

## Evolution Slots (v0.1 → Full Live2D)

| Future Capability | Mount Point (No Core Rewrite) |
| :--- | :--- |
| Auto contour CDT triangulation | Implement `MeshGenerator` in `@openrig/core` |
| 2D/3D corner synthesis | Extend `@openrig/core` interpolator & `@openrig/spec` |
| Glue seam constraints | Add `GlueConstraint` node type to `@openrig/spec` and solver pass in `RigRuntime` |
| Single-image / AI auto-segmentation | Add plugin inside `@openrig/importers` |
| Native Unity / Godot / Rust runtimes | Implement against `@openrig/spec` + golden contact-sheet tests |
