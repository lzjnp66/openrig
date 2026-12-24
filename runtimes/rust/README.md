# OpenRig Rust Native Runtime (`openrig-runtime`)

Zero-dependency (`std` only) native Rust evaluator implementing the OpenRig v0.4.0 6-step Evaluation Pipeline (`ARCHITECTURE.md`):

1. Modifier compilation slot (native rigs evaluated directly; smart modifiers baked to standard IR)
2. Parameter defaults & pose overrides
3. Fixed-timestep (`1/120s`) spring-damper physics
4. N-D recursive keyform interpolation (`linear`, `ease_in`, `ease_out`, `ease_in_out`, `step`, cubic-bezier) + sparse fallback
5. Grid & custom mesh generation + local `vertex_deltas` + sequential parent deformer chain (`MeshNode`, `RotationDeformer`, `WarpDeformer` bilinear / clamped Catmull-Rom bicubic)
6. `GlueConstraint` seam blending + bounds recomputation + stable `drawOrder` sorting

## Run Parity Tests

```bash
cargo test --offline
cargo run --offline --bin openrig_parity -- ../parity/fixtures/standard-rig/rig.json ../parity/fixtures/golden_frames.json
```
