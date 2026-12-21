export * from "./schema.js";
export * from "./operations.js";
export * from "./validate.js";

/**
 * Lightweight descriptor of the OpenRig IR schema for MCP/docs introspection.
 */
export function getSpecSummary() {
  return {
    schemaVersion: "0.1.0",
    nodeTypes: ["mesh", "rotation_deformer", "warp_deformer"],
    modifierTypes: ["breath", "blink", "hair_sway", "head_parallax"],
    blendModes: ["normal", "multiply", "screen", "add"],
    keyformProperties: ["position", "rotation", "scale", "opacity", "warp_deltas"],
  };
}
