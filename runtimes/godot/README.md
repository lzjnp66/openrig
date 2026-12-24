# OpenRig Godot 4 Native Runtime

GDScript addon implementing the OpenRig v0.4.0 6-step Evaluation Pipeline (`ARCHITECTURE.md`), `Node2D` player bridge (`openrig_player_2d.gd`), and premultiplied-alpha tint shader (`openrig_mesh.gdshader`).

## Run Headless Parity Verification (Godot 4)

```bash
godot4 --headless -s runtimes/godot/parity_runner.gd
```

## Godot 4 Integration

Copy `runtimes/godot/addons/openrig` into your project's `addons/openrig` directory and enable **OpenRig Runtime** in Project Settings → Plugins.
