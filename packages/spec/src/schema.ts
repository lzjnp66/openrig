import { z } from "zod";

export const SCHEMA_VERSION = "0.4.0" as const;

export const Vec2Schema = z.tuple([z.number(), z.number()]);
export type Vec2 = z.infer<typeof Vec2Schema>;

export const TrimBoxSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]);
export type TrimBox = z.infer<typeof TrimBoxSchema>;

export const Color4Schema = z.tuple([
  z.number().finite().min(0).max(1),
  z.number().finite().min(0).max(1),
  z.number().finite().min(0).max(1),
  z.number().finite().min(0).max(1),
]);
export type Color4 = z.infer<typeof Color4Schema>;

export const DEFAULT_MULTIPLY_COLOR: Color4 = [1, 1, 1, 1];
export const DEFAULT_SCREEN_COLOR: Color4 = [0, 0, 0, 0];

export const SemanticRoleSchema = z.enum([
  "bg",
  "body",
  "neck",
  "head",
  "ear_l",
  "ear_r",
  "eye_white_l",
  "eye_white_r",
  "pupil_l",
  "pupil_r",
  "eyelid_l",
  "eyelid_r",
  "eyebrow_l",
  "eyebrow_r",
  "mouth",
  "hair_front_l",
  "hair_front_r",
  "hair_front_c",
  "hair_back",
  "accessory",
  "custom",
]);
export type SemanticRole = z.infer<typeof SemanticRoleSchema>;

export const BlendModeSchema = z.enum(["normal", "multiply", "screen", "add"]);
export type BlendMode = z.infer<typeof BlendModeSchema>;

export const AssetDefSchema = z.object({
  path: z.string().min(1),
  width: z.number().positive(),
  height: z.number().positive(),
  trimBox: TrimBoxSchema.optional(),
});
export type AssetDef = z.infer<typeof AssetDefSchema>;

export const ParameterDefSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  min: z.number(),
  max: z.number(),
  default: z.number(),
  group: z.string().optional(),
});
export type ParameterDef = z.infer<typeof ParameterDefSchema>;

export const MeshSpecSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("grid"),
    cols: z.number().int().min(1).max(64),
    rows: z.number().int().min(1).max(64),
  }),
  z.object({
    kind: z.literal("custom"),
    vertices: z.array(z.number()),
    uvs: z.array(z.number()),
    triangles: z.array(z.number().int().nonnegative()),
    contourParams: z
      .object({
        density: z.number().int().min(2).max(48),
        alphaThreshold: z.number().int().min(1).max(255),
        paddingPx: z.number().min(0).max(32),
      })
      .optional(),
  }),
]);
export type MeshSpec = z.infer<typeof MeshSpecSchema>;

export const ClipRefSchema = z.object({
  targetIds: z.array(z.string().min(1)),
  inverted: z.boolean().optional(),
});
export type ClipRef = z.infer<typeof ClipRefSchema>;

export const MeshNodeSchema = z.object({
  id: z.string().min(1),
  type: z.literal("mesh"),
  name: z.string().min(1),
  parentId: z.string().min(1).nullable(),
  assetId: z.string().min(1),
  semanticRole: SemanticRoleSchema.optional(),
  position: Vec2Schema,
  pivot: Vec2Schema,
  rotation: z.number().default(0),
  scale: Vec2Schema.default([1, 1]),
  zDepth: z.number().default(0),
  drawOrder: z.number().default(0),
  opacity: z.number().min(0).max(1).default(1),
  visible: z.boolean().default(true),
  blendMode: BlendModeSchema.default("normal"),
  multiplyColor: Color4Schema.optional(),
  screenColor: Color4Schema.optional(),
  clipTo: ClipRefSchema.optional(),
  meshSpec: MeshSpecSchema,
});
export type MeshNode = z.infer<typeof MeshNodeSchema>;

export const RotationDeformerNodeSchema = z.object({
  id: z.string().min(1),
  type: z.literal("rotation_deformer"),
  name: z.string().min(1),
  parentId: z.string().min(1).nullable(),
  position: Vec2Schema,
  rotation: z.number().default(0),
  scale: Vec2Schema.default([1, 1]),
});
export type RotationDeformerNode = z.infer<typeof RotationDeformerNodeSchema>;

export const WarpBoundsSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
});
export type WarpBounds = z.infer<typeof WarpBoundsSchema>;

export const WarpDeformerNodeSchema = z.object({
  id: z.string().min(1),
  type: z.literal("warp_deformer"),
  name: z.string().min(1),
  parentId: z.string().min(1).nullable(),
  bounds: WarpBoundsSchema,
  cols: z.number().int().min(2).max(16),
  rows: z.number().int().min(2).max(16),
  interpolation: z.enum(["bilinear", "bicubic"]).default("bilinear"),
  controlPoints: z.array(Vec2Schema),
});
export type WarpDeformerNode = z.infer<typeof WarpDeformerNodeSchema>;

export const SceneNodeSchema = z.discriminatedUnion("type", [
  MeshNodeSchema,
  RotationDeformerNodeSchema,
  WarpDeformerNodeSchema,
]);
export type SceneNode = z.infer<typeof SceneNodeSchema>;

/**
 * Keyform target property.
 * Additive offsets: position, rotation, drawOrder, warp_deltas, vertex_deltas.
 * Multiplicative factors: scale, opacity, multiplyColor.
 * Screen blend composition: screenColor (a + b - a * b).
 */
export const KeyformPropertySchema = z.enum([
  "position",
  "rotation",
  "scale",
  "opacity",
  "warp_deltas",
  "vertex_deltas",
  "drawOrder",
  "multiplyColor",
  "screenColor",
]);
export type KeyformProperty = z.infer<typeof KeyformPropertySchema>;

export const KeyformValueSchema = z.union([
  z.number(),
  Vec2Schema,
  Color4Schema,
  z.array(Vec2Schema),
]);
export type KeyformValue = z.infer<typeof KeyformValueSchema>;

export const CubicBezierCurveSchema = z.tuple([
  z.number().finite().min(0).max(1),
  z.number().finite(),
  z.number().finite().min(0).max(1),
  z.number().finite(),
]);
export type CubicBezierCurve = z.infer<typeof CubicBezierCurveSchema>;

export const KeyformCurvePresetSchema = z.enum([
  "linear",
  "ease_in",
  "ease_out",
  "ease_in_out",
  "step",
]);
export type KeyformCurvePreset = z.infer<typeof KeyformCurvePresetSchema>;

export const KeyformCurveSchema = z.union([
  KeyformCurvePresetSchema,
  CubicBezierCurveSchema,
]);
export type KeyformCurve = z.infer<typeof KeyformCurveSchema>;

export const KeyformBindingSchema = z.object({
  id: z.string().min(1),
  targetId: z.string().min(1),
  property: KeyformPropertySchema,
  coords: z.record(z.string().min(1), z.number()),
  value: KeyformValueSchema,
  curve: KeyformCurveSchema.optional(),
});
export type KeyformBinding = z.infer<typeof KeyformBindingSchema>;

export const BreathModifierSchema = z.object({
  id: z.string().min(1),
  type: z.literal("breath"),
  enabled: z.boolean().default(true),
  bodyIds: z.array(z.string().min(1)),
  headIds: z.array(z.string().min(1)),
  amplitudeY: z.number().default(6),
  scaleAmp: z.number().default(0.015),
  periodSec: z.number().positive().default(3.6),
});
export type BreathModifier = z.infer<typeof BreathModifierSchema>;

export const BlinkModifierSchema = z.object({
  id: z.string().min(1),
  type: z.literal("blink"),
  enabled: z.boolean().default(true),
  leftEyeIds: z.array(z.string().min(1)),
  rightEyeIds: z.array(z.string().min(1)),
  leftEyelidIds: z.array(z.string().min(1)),
  rightEyelidIds: z.array(z.string().min(1)),
  mode: z.enum(["squash", "clip"]).default("squash"),
  autoIntervalSec: z.number().positive().default(3.8),
  blinkDurationSec: z.number().positive().default(0.18),
});
export type BlinkModifier = z.infer<typeof BlinkModifierSchema>;

export const HairSwayModifierSchema = z.object({
  id: z.string().min(1),
  type: z.literal("hair_sway"),
  enabled: z.boolean().default(true),
  targetIds: z.array(z.string().min(1)),
  anchorEdge: z.enum(["top", "bottom", "left", "right"]).default("top"),
  amplitudePx: z.number().default(24),
  stiffness: z.number().positive().default(26),
  damping: z.number().positive().default(4.2),
  windStrength: z.number().default(0.55),
  phaseOffset: z.number().default(0),
  cols: z.number().int().min(2).max(8).default(3),
  rows: z.number().int().min(2).max(8).default(4),
});
export type HairSwayModifier = z.infer<typeof HairSwayModifierSchema>;

export const HeadParallaxModifierSchema = z.object({
  id: z.string().min(1),
  type: z.literal("head_parallax"),
  enabled: z.boolean().default(true),
  headNodeId: z.string().min(1),
  affectedIds: z.array(z.string().min(1)),
  rangeX: z.number().default(18),
  rangeY: z.number().default(12),
  tiltDeg: z.number().default(6),
  pupilIds: z.array(z.string().min(1)).default([]),
  pupilRangePx: z.number().default(10),
});
export type HeadParallaxModifier = z.infer<typeof HeadParallaxModifierSchema>;

export const LipSyncModifierSchema = z.object({
  id: z.string().min(1),
  type: z.literal("lip_sync"),
  enabled: z.boolean().default(true),
  mouthIds: z.array(z.string().min(1)),
  jawIds: z.array(z.string().min(1)).default([]),
  openScaleY: z.number().min(0.1).max(4).default(1.65),
  openOffsetY: z.number().default(4),
  smileScaleX: z.number().min(0.5).max(2).default(1.14),
  smileOffsetY: z.number().default(-2.5),
  jawDropPx: z.number().default(6),
});
export type LipSyncModifier = z.infer<typeof LipSyncModifierSchema>;

export const SmartModifierSchema = z.discriminatedUnion("type", [
  BreathModifierSchema,
  BlinkModifierSchema,
  HairSwayModifierSchema,
  HeadParallaxModifierSchema,
  LipSyncModifierSchema,
]);
export type SmartModifier = z.infer<typeof SmartModifierSchema>;

export const GlueVertexPairSchema = z.object({
  indexA: z.number().int().nonnegative(),
  indexB: z.number().int().nonnegative(),
  weight: z.number().min(0).max(1).default(1),
});
export type GlueVertexPair = z.infer<typeof GlueVertexPairSchema>;

export const GlueConstraintSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  enabled: z.boolean().default(true),
  meshAId: z.string().min(1),
  meshBId: z.string().min(1),
  bias: z.number().min(0).max(1).default(0.5),
  strength: z.number().min(0).max(1).default(1),
  pairs: z.array(GlueVertexPairSchema),
});
export type GlueConstraint = z.infer<typeof GlueConstraintSchema>;

export const PhysicsRigDefSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean().default(true),
  inputParamId: z.string().min(1),
  outputParamId: z.string().min(1),
  stiffness: z.number().positive().default(28),
  damping: z.number().positive().default(4.5),
  gravity: z.number().default(0),
  windAmplitude: z.number().default(0.2),
  windFrequency: z.number().default(0.45),
  scale: z.number().default(1),
});
export type PhysicsRigDef = z.infer<typeof PhysicsRigDefSchema>;

export const OpenRigProjectSchema = z.object({
  schemaVersion: z.enum(["0.1.0", "0.2.0", "0.3.0", "0.4.0"]),
  meta: z.object({
    name: z.string().min(1),
    author: z.string().optional(),
    canvas: z.object({
      width: z.number().positive(),
      height: z.number().positive(),
    }),
  }),
  assets: z.record(z.string().min(1), AssetDefSchema),
  parameters: z.array(ParameterDefSchema),
  nodes: z.array(SceneNodeSchema),
  keyforms: z.array(KeyformBindingSchema),
  modifiers: z.array(SmartModifierSchema),
  physics: z.array(PhysicsRigDefSchema),
  glue: z.array(GlueConstraintSchema).optional(),
  presets: z.record(z.string().min(1), z.record(z.string().min(1), z.number())),
});
export type OpenRigProject = z.infer<typeof OpenRigProjectSchema>;
