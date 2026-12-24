import { OpenRigProject, OpenRigProjectSchema, SCHEMA_VERSION } from "./schema.js";

/**
 * Validates and migrates a raw v0.1.0, v0.2.0, v0.3.0, or v0.4.0 project payload to v0.4.0,
 * preserving all nodes, parameters, keyforms (including optional curve), tint colors,
 * modifiers, physics, and presets, materializing `glue: []` when omitted, and returning
 * a clean deep clone.
 */
export function migrateProject(raw: unknown): OpenRigProject {
  const parsed = OpenRigProjectSchema.parse(raw);
  const cloned = structuredClone(parsed);
  return {
    ...cloned,
    schemaVersion: SCHEMA_VERSION,
    glue: cloned.glue ?? [],
  };
}
