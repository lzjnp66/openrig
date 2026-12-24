# `@openrig/player`

Lightweight, tree-shakeable, zero-editor-dependency WebGL2 player SDK for embedding OpenRig portraits in Web apps and interactive pages.

- Zero runtime dependencies (no React, Zustand, `ag-psd`, `pngjs`, `playwright-core`, or Node built-ins)
- Full v0.4.0 evaluation pipeline (`RigRuntime`, 5 Smart Modifiers, `vertex_deltas`, `drawOrder`, `KeyformCurve`, `multiplyColor` / `screenColor`, `GlueConstraint`)
- Premultiplied-alpha WebGL2 renderer with MaxRects texture atlas packing and FBO `clipTo` masking
- Optional browser drivers (`@openrig/player/drivers`) with lazily split MediaPipe webcam tracking and Web Audio microphone lip-sync

## Quick Start (Vite / ESM)

```ts
import { mountOpenRigPlayer } from "@openrig/player";

const canvas = document.getElementById("rig") as HTMLCanvasElement;
const player = await mountOpenRigPlayer(canvas, {
  rigUrl: "/assets/my-character/rig.json",
  transparent: true,
  useAtlas: true,
  tracking: true,
});

player.setPreset("smile");
console.log(player.getStats());

// Cleanup on unmount
player.dispose();
```
