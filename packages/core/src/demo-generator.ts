import { PNG } from "pngjs";
import { createDemoProjectRaw } from "./demo-raw.js";
import { DemoProjectBundle } from "./types.js";

export type {
  DebugWarpOverlay,
  DemoProjectBundle,
  EvaluatedFrame,
  EvaluatedMesh,
  ModifierCompiler,
} from "./types.js";
export type { RawDemoLayer, RawDemoProjectBundle } from "./demo-raw.js";
export { createDemoProjectRaw } from "./demo-raw.js";

export function createDemoProject(options?: { rigged?: boolean }): DemoProjectBundle {
  const { project, layers } = createDemoProjectRaw(options);
  const files: Record<string, Buffer> = {};

  for (const layer of layers) {
    const png = new PNG({ width: layer.width, height: layer.height });
    png.data.set(layer.rgba);
    const asset = project.assets[layer.id];
    const relPath = asset ? asset.path : `assets/layers/${layer.id}.png`;
    files[relPath] = PNG.sync.write(png);
  }

  return { project, files };
}
