import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../..");
const fixturesDir = resolve(__dirname, "../fixtures");
const rigDir = resolve(fixturesDir, "standard-rig");
const layersDir = resolve(rigDir, "assets/layers");

const require = createRequire(import.meta.url);
const { PNG } = require(resolve(repoRoot, "packages/core/node_modules/pngjs"));

const { SCHEMA_VERSION, validateProject } = await import(
  `file:///${resolve(repoRoot, "packages/spec/dist/index.js").replace(/\\/g, "/")}`
);
const { RigRuntime } = await import(
  `file:///${resolve(repoRoot, "packages/core/dist/index.js").replace(/\\/g, "/")}`
);
const { renderContactSheet } = await import(
  `file:///${resolve(repoRoot, "packages/renderer-webgl/dist/index.js").replace(/\\/g, "/")}`
);

function makeSolidPng(width, height, rgbaFn) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = rgbaFn(x, y, width, height);
      const i = (y * width + x) * 4;
      png.data[i] = r;
      png.data[i + 1] = g;
      png.data[i + 2] = b;
      png.data[i + 3] = a;
    }
  }
  return PNG.sync.write(png);
}

function writeLayer(name, width, height, rgbaFn) {
  mkdirSync(layersDir, { recursive: true });
  const relPath = `assets/layers/${name}.png`;
  writeFileSync(resolve(rigDir, relPath), makeSolidPng(width, height, rgbaFn));
  return { path: relPath, width, height };
}

function makeWarpRestPoints(bounds, cols, rows) {
  const pts = [];
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      pts.push([bounds.x + u * bounds.width, bounds.y + v * bounds.height]);
    }
  }
  return pts;
}

function makeWarpDeltas(cols, rows, swayX, droopY) {
  const deltas = [];
  for (let r = 0; r < rows; r++) {
    const t = r / (rows - 1);
    const w = t * t;
    for (let c = 0; c < cols; c++) {
      deltas.push([swayX * w, droopY * w]);
    }
  }
  return deltas;
}

const assets = {
  bg: writeLayer("bg", 256, 256, (x, y, w, h) => [
    26 + Math.round((y / h) * 18),
    32 + Math.round((x / w) * 16),
    48 + Math.round((y / h) * 24),
    255,
  ]),
  hair_back: writeLayer("hair_back", 120, 150, (x, y, w, h) => {
    const dx = (x - w * 0.5) / (w * 0.48);
    const dy = (y - h * 0.45) / (h * 0.52);
    return dx * dx + dy * dy <= 1 ? [68, 86, 146, 255] : [0, 0, 0, 0];
  }),
  torso: writeLayer("torso", 100, 90, (x, y, w, h) => {
    const inX = Math.abs(x - w * 0.5) <= w * (0.28 + 0.18 * (y / h));
    return inX ? [225, 232, 245, 255] : [0, 0, 0, 0];
  }),
  arm: writeLayer("arm", 36, 80, (x, y, w, h) => {
    const dx = (x - w * 0.5) / (w * 0.42);
    const dy = (y - h * 0.5) / (h * 0.48);
    return dx * dx + dy * dy <= 1 ? [190, 210, 240, 255] : [0, 0, 0, 0];
  }),
  head: writeLayer("head", 100, 100, (x, y, w, h) => {
    const dx = (x - w * 0.5) / (w * 0.44);
    const dy = (y - h * 0.5) / (h * 0.46);
    return dx * dx + dy * dy <= 1 ? [252, 224, 208, 255] : [0, 0, 0, 0];
  }),
  eye_white: writeLayer("eye_white", 24, 16, (x, y, w, h) => {
    const dx = (x - w * 0.5) / (w * 0.48);
    const dy = (y - h * 0.5) / (h * 0.45);
    return dx * dx + dy * dy <= 1 ? [250, 252, 255, 255] : [0, 0, 0, 0];
  }),
  pupil: writeLayer("pupil", 12, 12, (x, y, w, h) => {
    const dx = (x - w * 0.5) / (w * 0.46);
    const dy = (y - h * 0.5) / (h * 0.46);
    return dx * dx + dy * dy <= 1 ? [44, 122, 218, 255] : [0, 0, 0, 0];
  }),
  mouth: writeLayer("mouth", 28, 14, (x, y, w, h) => {
    const dx = (x - w * 0.5) / (w * 0.42);
    const dy = (y - h * 0.5) / (h * 0.36);
    return dx * dx + dy * dy <= 1 ? [214, 98, 108, 255] : [0, 0, 0, 0];
  }),
};

const warpBounds = { x: 68, y: 50, width: 120, height: 150 };
const project = {
  schemaVersion: SCHEMA_VERSION,
  meta: {
    name: "OpenRig Standard Parity Rig",
    author: "OpenRig Apache-2.0",
    canvas: { width: 256, height: 256 },
  },
  assets,
  parameters: [
    { id: "ParamAngleX", name: "Angle X", min: -30, max: 30, default: 0, group: "Head" },
    { id: "ParamAngleY", name: "Angle Y", min: -30, max: 30, default: 0, group: "Head" },
    { id: "ParamMouthOpenY", name: "Mouth Open", min: 0, max: 1, default: 0, group: "Mouth" },
    { id: "ParamArmDepth", name: "Arm Depth", min: 0, max: 1, default: 0, group: "Body" },
    { id: "ParamBlush", name: "Blush", min: 0, max: 1, default: 0, group: "Expression" },
    { id: "ParamWind", name: "Wind", min: -1, max: 1, default: 0, group: "Physics" },
    { id: "ParamPhysics_Hair", name: "Hair Physics", min: -2, max: 2, default: 0, group: "Physics" },
  ],
  nodes: [
    {
      id: "bg",
      type: "mesh",
      name: "Background",
      parentId: null,
      assetId: "bg",
      semanticRole: "bg",
      position: [0, 0],
      pivot: [0.5, 0.5],
      rotation: 0,
      scale: [1, 1],
      zDepth: -1,
      drawOrder: 10,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      meshSpec: { kind: "grid", cols: 2, rows: 2 },
    },
    {
      id: "warp_hair",
      type: "warp_deformer",
      name: "Hair Warp Bicubic",
      parentId: null,
      bounds: warpBounds,
      cols: 4,
      rows: 4,
      interpolation: "bicubic",
      controlPoints: makeWarpRestPoints(warpBounds, 4, 4),
    },
    {
      id: "hair_back",
      type: "mesh",
      name: "Hair Back",
      parentId: "warp_hair",
      assetId: "hair_back",
      semanticRole: "hair_back",
      position: [68, 50],
      pivot: [0.5, 0.1],
      rotation: 0,
      scale: [1, 1],
      zDepth: -0.4,
      drawOrder: 20,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      meshSpec: { kind: "grid", cols: 2, rows: 3 },
    },
    {
      id: "torso",
      type: "mesh",
      name: "Torso",
      parentId: null,
      assetId: "torso",
      semanticRole: "body",
      position: [78, 150],
      pivot: [0.5, 0.5],
      rotation: 0,
      scale: [1, 1],
      zDepth: 0,
      drawOrder: 30,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      multiplyColor: [0.95, 0.96, 1.0, 1.0],
      meshSpec: { kind: "grid", cols: 2, rows: 2 },
    },
    {
      id: "arm",
      type: "mesh",
      name: "Arm",
      parentId: null,
      assetId: "arm",
      semanticRole: "accessory",
      position: [132, 156],
      pivot: [0.5, 0.15],
      rotation: 0,
      scale: [1, 1],
      zDepth: 0.2,
      drawOrder: 50,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      meshSpec: { kind: "grid", cols: 2, rows: 2 },
    },
    {
      id: "rot_head",
      type: "rotation_deformer",
      name: "Head Pivot",
      parentId: null,
      position: [128, 148],
      rotation: 0,
      scale: [1, 1],
    },
    {
      id: "head",
      type: "mesh",
      name: "Head",
      parentId: "rot_head",
      assetId: "head",
      semanticRole: "head",
      position: [78, 56],
      pivot: [0.5, 0.85],
      rotation: 0,
      scale: [1, 1],
      zDepth: 0.1,
      drawOrder: 40,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      meshSpec: {
        kind: "custom",
        vertices: [
          0, 0,
          100, 0,
          100, 100,
          50, 100,
          0, 100,
          50, 50,
        ],
        uvs: [
          0, 0,
          1, 0,
          1, 1,
          0.5, 1,
          0, 1,
          0.5, 0.5,
        ],
        triangles: [
          0, 1, 5,
          1, 2, 5,
          2, 3, 5,
          3, 4, 5,
          4, 0, 5,
        ],
      },
    },
    {
      id: "eye_white",
      type: "mesh",
      name: "Eye White",
      parentId: "head",
      assetId: "eye_white",
      semanticRole: "eye_white_l",
      position: [104, 96],
      pivot: [0.5, 0.5],
      rotation: 0,
      scale: [1, 1],
      zDepth: 0.3,
      drawOrder: 44,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      meshSpec: { kind: "grid", cols: 1, rows: 1 },
    },
    {
      id: "pupil",
      type: "mesh",
      name: "Pupil",
      parentId: "head",
      assetId: "pupil",
      semanticRole: "pupil_l",
      position: [110, 98],
      pivot: [0.5, 0.5],
      rotation: 0,
      scale: [1, 1],
      zDepth: 0.4,
      drawOrder: 45,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      clipTo: { targetIds: ["eye_white"] },
      meshSpec: { kind: "grid", cols: 1, rows: 1 },
    },
    {
      id: "mouth",
      type: "mesh",
      name: "Mouth",
      parentId: "head",
      assetId: "mouth",
      semanticRole: "mouth",
      position: [114, 126],
      pivot: [0.5, 0.5],
      rotation: 0,
      scale: [1, 1],
      zDepth: 0.35,
      drawOrder: 46,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      meshSpec: { kind: "grid", cols: 2, rows: 1 },
    },
  ],
  keyforms: [
    // 2D rotation deformer keyforms with named & custom cubic-bezier curves
    {
      id: "kf_head_rot_ll",
      targetId: "rot_head",
      property: "rotation",
      coords: { ParamAngleX: -30, ParamAngleY: -30 },
      value: -8,
      curve: "ease_in_out",
    },
    {
      id: "kf_head_rot_lh",
      targetId: "rot_head",
      property: "rotation",
      coords: { ParamAngleX: -30, ParamAngleY: 30 },
      value: -4,
      curve: "ease_in_out",
    },
    {
      id: "kf_head_rot_hl",
      targetId: "rot_head",
      property: "rotation",
      coords: { ParamAngleX: 30, ParamAngleY: -30 },
      value: 4,
      curve: [0.34, 1.25, 0.64, 1.0],
    },
    {
      id: "kf_head_rot_hh",
      targetId: "rot_head",
      property: "rotation",
      coords: { ParamAngleX: 30, ParamAngleY: 30 },
      value: 8,
      curve: [0.34, 1.25, 0.64, 1.0],
    },
    {
      id: "kf_head_pos_ll",
      targetId: "rot_head",
      property: "position",
      coords: { ParamAngleX: -30, ParamAngleY: -30 },
      value: [-10, -6],
      curve: "ease_in_out",
    },
    {
      id: "kf_head_pos_lh",
      targetId: "rot_head",
      property: "position",
      coords: { ParamAngleX: -30, ParamAngleY: 30 },
      value: [-10, 6],
      curve: "ease_in_out",
    },
    {
      id: "kf_head_pos_hl",
      targetId: "rot_head",
      property: "position",
      coords: { ParamAngleX: 30, ParamAngleY: -30 },
      value: [10, -6],
      curve: [0.34, 1.25, 0.64, 1.0],
    },
    {
      id: "kf_head_pos_hh",
      targetId: "rot_head",
      property: "position",
      coords: { ParamAngleX: 30, ParamAngleY: 30 },
      value: [10, 6],
      curve: [0.34, 1.25, 0.64, 1.0],
    },
    // Dynamic drawOrder + multiplyColor with step curve on arm
    {
      id: "kf_arm_order_0",
      targetId: "arm",
      property: "drawOrder",
      coords: { ParamArmDepth: 0 },
      value: 0,
      curve: "step",
    },
    {
      id: "kf_arm_order_1",
      targetId: "arm",
      property: "drawOrder",
      coords: { ParamArmDepth: 1 },
      value: -25,
    },
    {
      id: "kf_arm_mul_0",
      targetId: "arm",
      property: "multiplyColor",
      coords: { ParamArmDepth: 0 },
      value: [1, 1, 1, 1],
    },
    {
      id: "kf_arm_mul_1",
      targetId: "arm",
      property: "multiplyColor",
      coords: { ParamArmDepth: 1 },
      value: [0.75, 0.78, 0.9, 1],
    },
    // Blush screenColor on head
    {
      id: "kf_head_blush_0",
      targetId: "head",
      property: "screenColor",
      coords: { ParamBlush: 0 },
      value: [0, 0, 0, 0],
    },
    {
      id: "kf_head_blush_1",
      targetId: "head",
      property: "screenColor",
      coords: { ParamBlush: 1 },
      value: [0.35, 0.08, 0.1, 0],
    },
    // Local vertex_deltas on mouth with ease_out curve
    {
      id: "kf_mouth_vtx_0",
      targetId: "mouth",
      property: "vertex_deltas",
      coords: { ParamMouthOpenY: 0 },
      value: [
        [0, 0], [0, 0], [0, 0],
        [0, 0], [0, 0], [0, 0],
      ],
      curve: "ease_out",
    },
    {
      id: "kf_mouth_vtx_1",
      targetId: "mouth",
      property: "vertex_deltas",
      coords: { ParamMouthOpenY: 1 },
      value: [
        [2, -3], [0, -5], [-2, -3],
        [2, 5], [0, 8], [-2, 5],
      ],
    },
    // Hair bicubic warp_deltas driven by physics
    {
      id: "kf_hair_warp_neg",
      targetId: "warp_hair",
      property: "warp_deltas",
      coords: { ParamPhysics_Hair: -1 },
      value: makeWarpDeltas(4, 4, -22, 4),
    },
    {
      id: "kf_hair_warp_zero",
      targetId: "warp_hair",
      property: "warp_deltas",
      coords: { ParamPhysics_Hair: 0 },
      value: makeWarpDeltas(4, 4, 0, 0),
    },
    {
      id: "kf_hair_warp_pos",
      targetId: "warp_hair",
      property: "warp_deltas",
      coords: { ParamPhysics_Hair: 1 },
      value: makeWarpDeltas(4, 4, 22, 4),
    },
  ],
  modifiers: [],
  physics: [
    {
      id: "phys_hair",
      enabled: true,
      inputParamId: "ParamWind",
      outputParamId: "ParamPhysics_Hair",
      stiffness: 24,
      damping: 4.0,
      gravity: 0.0,
      windAmplitude: 0.15,
      windFrequency: 0.5,
      scale: 0.9,
    },
  ],
  glue: [
    {
      id: "glue_neck",
      name: "Head Torso Seam",
      enabled: true,
      meshAId: "head",
      meshBId: "torso",
      bias: 0.5,
      strength: 0.6,
      pairs: [
        // Head vertex 3 is bottom-center (50, 100) -> canvas (128, 156); torso vertex 1 is top-center (50, 0) -> canvas (128, 150)
        { indexA: 3, indexB: 1, weight: 1.0 },
      ],
    },
  ],
  presets: {
    default: {
      ParamAngleX: 0,
      ParamAngleY: 0,
      ParamMouthOpenY: 0,
      ParamArmDepth: 0,
      ParamBlush: 0,
      ParamWind: 0,
    },
    turn_left: { ParamAngleX: -24, ParamAngleY: -6 },
    turn_up_right: { ParamAngleX: 20, ParamAngleY: 18 },
    arm_behind: { ParamArmDepth: 1, ParamAngleX: -10 },
    smile_blush: { ParamMouthOpenY: 0.85, ParamBlush: 1, ParamAngleY: 6 },
    wind_physics: { ParamWind: 1, ParamAngleX: 12 },
  },
};

const validation = validateProject(project);
if (!validation.ok) {
  console.error("Standard parity rig invalid:", JSON.stringify(validation, null, 2));
  process.exit(1);
}

mkdirSync(rigDir, { recursive: true });
writeFileSync(resolve(rigDir, "rig.json"), JSON.stringify(project, null, 2), "utf-8");

const poseSpecs = [
  { name: "default", overrides: project.presets.default, dt: 0, steps: 1 },
  { name: "turn_left", overrides: project.presets.turn_left, dt: 0, steps: 1 },
  { name: "turn_up_right", overrides: project.presets.turn_up_right, dt: 0, steps: 1 },
  { name: "arm_behind", overrides: project.presets.arm_behind, dt: 0, steps: 1 },
  { name: "smile_blush", overrides: project.presets.smile_blush, dt: 0, steps: 1 },
  { name: "wind_physics", overrides: project.presets.wind_physics, dt: 1 / 60, steps: 30 },
];

const round6 = (n) => Math.round(n * 1e6) / 1e6;
const rt = new RigRuntime(project, []);
const goldenFrames = [];
for (const spec of poseSpecs) {
  rt.resetPhysics();
  let frame = null;
  for (let i = 0; i < spec.steps; i++) {
    frame = rt.step(spec.dt, spec.overrides, false);
  }
  goldenFrames.push({
    pose: spec.name,
    overrides: spec.overrides,
    dt: spec.dt,
    steps: spec.steps,
    meshes: frame.meshes.map((m) => ({
      nodeId: m.nodeId,
      drawOrder: round6(m.drawOrder),
      opacity: round6(m.opacity),
      visible: m.visible,
      multiplyColor: m.multiplyColor.map(round6),
      screenColor: m.screenColor.map(round6),
      pivotCanvas: m.pivotCanvas.map(round6),
      bounds: {
        x: round6(m.bounds.x),
        y: round6(m.bounds.y),
        width: round6(m.bounds.width),
        height: round6(m.bounds.height),
      },
      vertices: Array.from(m.vertices, round6),
    })),
  });
}

writeFileSync(
  resolve(fixturesDir, "golden_frames.json"),
  JSON.stringify(
    {
      schemaVersion: SCHEMA_VERSION,
      rig: "standard-rig/rig.json",
      frames: goldenFrames,
    },
    null,
    2,
  ),
  "utf-8",
);

const sheetPath = resolve(fixturesDir, "golden_contact_sheet.png");
const res = await renderContactSheet(rigDir, {
  outputPath: sheetPath,
  poses: poseSpecs.map((p) => p.name),
  tileWidth: 160,
  tileHeight: 160,
  cols: 3,
  useAtlas: true,
});

console.log(`Generated standard-rig fixture -> ${rigDir}`);
console.log(`Generated golden_frames.json (${goldenFrames.length} poses)`);
console.log(`Generated golden_contact_sheet.png (${res.width}x${res.height}) -> ${res.outputPath}`);
