import { SCHEMA_VERSION } from "./schema.js";

export * from "./schema.js";
export * from "./migrate.js";
export * from "./operations.js";
export * from "./validate.js";

/**
 * Lightweight descriptor of the OpenRig IR schema for MCP/docs introspection.
 */
export function getSpecSummary() {
  return {
    schemaVersion: SCHEMA_VERSION,
    nodeTypes: ["mesh", "rotation_deformer", "warp_deformer"],
    modifierTypes: ["breath", "blink", "hair_sway", "head_parallax", "lip_sync"],
    blendModes: ["normal", "multiply", "screen", "add"],
    keyformProperties: [
      "position",
      "rotation",
      "scale",
      "opacity",
      "warp_deltas",
      "vertex_deltas",
      "drawOrder",
      "multiplyColor",
      "screenColor",
    ],
    keyformCurves: ["linear", "ease_in", "ease_out", "ease_in_out", "step", "cubic_bezier"],
    supportsGlue: true,
    supportsTint: true,
  };
}
