import {
  OpenRigProject,
  ParameterDef,
  SCHEMA_VERSION,
  SceneNode,
  SmartModifier,
  Vec2,
} from "@openrig/spec";

export interface RawDemoLayer {
  id: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

export interface RawDemoProjectBundle {
  project: OpenRigProject;
  layers: RawDemoLayer[];
}

interface RawCanvas {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function createCanvas(w: number, h: number): RawCanvas {
  return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
}

function blendPixel(
  canvas: RawCanvas,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  if (a <= 0 || x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
  const idx = (y * canvas.width + x) * 4;
  const dstA = canvas.data[idx + 3] / 255;
  const srcA = clamp01(a);
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;

  const dstR = canvas.data[idx];
  const dstG = canvas.data[idx + 1];
  const dstB = canvas.data[idx + 2];

  canvas.data[idx] = Math.round((r * srcA + dstR * dstA * (1 - srcA)) / outA);
  canvas.data[idx + 1] = Math.round((g * srcA + dstG * dstA * (1 - srcA)) / outA);
  canvas.data[idx + 2] = Math.round((b * srcA + dstB * dstA * (1 - srcA)) / outA);
  canvas.data[idx + 3] = Math.round(outA * 255);
}

function trimLayer(
  canvas: RawCanvas,
): { rgba: Uint8ClampedArray; x: number; y: number; width: number; height: number } {
  let minX = canvas.width;
  let minY = canvas.height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const a = canvas.data[(y * canvas.width + x) * 4 + 3];
      if (a > 2) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { rgba: new Uint8ClampedArray(4 * 4 * 4), x: 0, y: 0, width: 4, height: 4 };
  }

  const pad = 4;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(canvas.width - 1, maxX + pad);
  maxY = Math.min(canvas.height - 1, maxY + pad);

  const tw = maxX - minX + 1;
  const th = maxY - minY + 1;
  const trimmed = new Uint8ClampedArray(tw * th * 4);

  for (let y = 0; y < th; y++) {
    const srcStart = ((minY + y) * canvas.width + minX) * 4;
    const dstStart = y * tw * 4;
    trimmed.set(canvas.data.subarray(srcStart, srcStart + tw * 4), dstStart);
  }

  return { rgba: trimmed, x: minX, y: minY, width: tw, height: th };
}

function paintRect(
  canvas: RawCanvas,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  fn: (x: number, y: number) => [number, number, number, number] | null,
): void {
  const lx = Math.max(0, Math.floor(x0));
  const ly = Math.max(0, Math.floor(y0));
  const rx = Math.min(canvas.width - 1, Math.ceil(x1));
  const ry = Math.min(canvas.height - 1, Math.ceil(y1));
  for (let y = ly; y <= ry; y++) {
    for (let x = lx; x <= rx; x++) {
      const c = fn(x, y);
      if (c && c[3] > 0) blendPixel(canvas, x, y, c[0], c[1], c[2], c[3]);
    }
  }
}

function sdEllipse(px: number, py: number, cx: number, cy: number, rx: number, ry: number): number {
  const nx = (px - cx) / rx;
  const ny = (py - cy) / ry;
  const d = Math.sqrt(nx * nx + ny * ny);
  return (d - 1) * Math.min(rx, ry);
}

function sdSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay || 1));
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  return Math.sqrt(dx * dx + dy * dy);
}

function makeBgHalo(W: number, H: number): RawCanvas {
  const p = createCanvas(W, H);
  const cx = W * 0.5;
  const cy = 285;
  paintRect(p, 20, 40, W - 20, 520, (x, y) => {
    const r = Math.hypot(x - cx, y - cy);
    const disc = 1 - smoothstep(188, 198, r);
    const ring = (1 - smoothstep(3, 6, Math.abs(r - 208))) * 0.55;
    const innerRing = (1 - smoothstep(1.5, 3, Math.abs(r - 170))) * 0.25;
    const t = clamp01((y - 90) / 390);
    const rr = 32 + 24 * t;
    const gg = 78 + 110 * (1 - t);
    const bb = 132 + 100 * (1 - t);
    const a = Math.min(1, disc * 0.22 + ring + innerRing);
    return a > 0.004 ? [rr, gg, bb, a] : null;
  });
  return p;
}

function makeHairBack(W: number, H: number): RawCanvas {
  const p = createCanvas(W, H);
  const cx = W * 0.5;
  paintRect(p, 70, 90, W - 70, 585, (x, y) => {
    const normY = clamp01((y - 140) / 420);
    const flare = Math.sin(normY * Math.PI * 0.72) * 34;
    const wave = Math.sin(y * 0.045) * 9 * normY;
    const halfW = 108 + flare + (x > cx ? wave : -wave * 0.6);
    const dOuter = Math.abs(x - cx) - halfW;
    const dCrown = sdEllipse(x, y, cx, 232, 114, 128);
    const tipWave = Math.sin((x - cx) * 0.06) * 14 + Math.cos((x - cx) * 0.11) * 7;
    const dBot = y - (548 + tipWave - Math.pow(Math.abs(x - cx) / 155, 2) * 18);
    const d = y < 232 ? Math.max(dCrown, dBot) : Math.max(dOuter, dBot);
    const cov = 1 - smoothstep(-1.5, 1.5, d);
    if (cov <= 0) return null;

    const shade = clamp01((y - 140) / 360);
    const strand = Math.sin((x - cx) * 0.21 + Math.sin(y * 0.03) * 1.4) * 0.5 + 0.5;
    const rim = smoothstep(-20, -2, dOuter) * 0.4;
    const r = 34 + shade * 18 + strand * 10 + rim * 28;
    const g = 46 + shade * 24 + strand * 16 + rim * 92;
    const b = 88 + shade * 38 + strand * 26 + rim * 120;
    return [r, g, b, cov];
  });
  return p;
}

function makeBody(W: number, H: number): RawCanvas {
  const p = createCanvas(W, H);
  const cx = W * 0.5;

  // Neck
  paintRect(p, cx - 34, 345, cx + 34, 438, (x, y) => {
    const hw = 25 + clamp01((y - 385) / 50) * 6;
    const cov = 1 - smoothstep(-1.2, 1.2, Math.abs(x - cx) - hw);
    if (cov <= 0) return null;
    const shadow = smoothstep(375, 425, y);
    return [248 - shadow * 26, 214 - shadow * 32, 198 - shadow * 26, cov];
  });

  // Shoulders & sailor uniform top
  paintRect(p, 110, 412, W - 110, H - 1, (x, y) => {
    const dx = Math.abs(x - cx);
    const t = clamp01((y - 420) / 220);
    const shoulderY = 424 + Math.pow(Math.max(0, dx - 28) / 108, 1.5) * 44;
    const sideW = 86 + smoothstep(0, 0.35, t) * 46 + t * 18;
    const d = Math.max(shoulderY - y, dx - sideW);
    const cov = 1 - smoothstep(-1.5, 1.5, d);
    if (cov <= 0) return null;

    const isBlouse = y < 492 && dx < 42 - (y - 422) * 0.45;
    if (isBlouse) {
      const sh = clamp01((y - 425) / 70);
      return [240 - sh * 14, 244 - sh * 12, 252 - sh * 8, cov];
    }

    const collarLimit = 492 + (1 - Math.abs(dx - 34) / 70) * 18;
    const isCollar = y < collarLimit && dx < 92 && y > shoulderY + 2;
    if (isCollar) {
      const stripe = Math.abs(y - (collarLimit - 12)) < 2.6 || Math.abs(y - (collarLimit - 20)) < 2.0;
      if (stripe) return [116, 206, 246, cov];
      const sh = clamp01(dx / 92);
      return [38 + sh * 12, 54 + sh * 14, 96 + sh * 16, cov];
    }

    const edgeSh = smoothstep(0.65, 1, dx / sideW);
    return [226 - edgeSh * 28, 233 - edgeSh * 26, 244 - edgeSh * 20, cov];
  });

  // Ribbon bow at collar
  paintRect(p, cx - 44, 468, cx + 44, 526, (x, y) => {
    const dx = x - cx;
    const dy = y - 486;
    const knot = 1 - smoothstep(-1, 1, sdEllipse(x, y, cx, 484, 9, 8));
    const leftWing = 1 - smoothstep(-1, 1, sdEllipse(dx * 0.94 + dy * 0.25, dy, -21, 3, 19, 10));
    const rightWing = 1 - smoothstep(-1, 1, sdEllipse(dx * 0.94 - dy * 0.25, dy, 21, 3, 19, 10));
    const tailL = 1 - smoothstep(-1, 1, sdSegment(x, y, cx - 5, 490, cx - 18, 520) - 5.5);
    const tailR = 1 - smoothstep(-1, 1, sdSegment(x, y, cx + 5, 490, cx + 18, 520) - 5.5);
    const cov = Math.max(knot, leftWing, rightWing, tailL, tailR);
    if (cov <= 0) return null;
    const hi = smoothstep(498, 474, y) * 32;
    return [52 + hi * 0.7, 168 + hi, 234 + hi * 0.6, cov];
  });

  return p;
}

function makeHead(W: number, H: number): RawCanvas {
  const p = createCanvas(W, H);
  const cx = W * 0.5;

  for (const side of [-1, 1]) {
    paintRect(p, cx + side * 80 - 20, 260, cx + side * 80 + 20, 326, (x, y) => {
      const d = sdEllipse(x, y, cx + side * 90, 294, 15, 24);
      const cov = 1 - smoothstep(-1.2, 1.2, d);
      if (cov <= 0) return null;
      const inner = 1 - smoothstep(-1, 1, sdEllipse(x, y, cx + side * 88, 296, 7, 12));
      return [252 - inner * 18, 218 - inner * 32, 200 - inner * 24, cov];
    });
  }

  paintRect(p, cx - 102, 148, cx + 102, 392, (x, y) => {
    const ny = (y - 260) / 118;
    const chinTaper = y > 272 ? 1 - Math.pow((y - 272) / 116, 1.75) * 0.56 : 1;
    const rx = Math.max(20, 92 * chinTaper);
    const d = Math.hypot((x - cx) / rx, ny) * 100 - 100;
    const cov = 1 - smoothstep(-1.3, 1.3, d);
    if (cov <= 0) return null;

    const blushL = Math.exp(-((x - (cx - 48)) ** 2 / 460 + (y - 310) ** 2 / 140)) * 0.36;
    const blushR = Math.exp(-((x - (cx + 48)) ** 2 / 460 + (y - 310) ** 2 / 140)) * 0.36;
    const blush = Math.min(0.45, blushL + blushR);
    const rim = smoothstep(78, 100, d + 100) * 0.25;
    const r = 255 - rim * 12;
    const g = 228 - blush * 44 - rim * 20;
    const b = 212 - blush * 38 - rim * 18;
    return [r, g, b, cov];
  });

  paintRect(p, cx - 8, 304, cx + 8, 322, (x, y) => {
    const d = sdSegment(x, y, cx, 310, cx + 1.5, 316) - 1.2;
    const cov = 1 - smoothstep(-0.8, 0.8, d);
    return cov > 0 ? [216, 166, 152, cov * 0.55] : null;
  });

  for (const side of [-1, 1]) {
    paintRect(p, cx + side * 42 - 28, 224, cx + side * 42 + 28, 248, (x, y) => {
      const lx = (x - (cx + side * 42)) * side;
      const curveY = 236 + Math.pow(lx / 22, 2) * 5 - lx * 0.08;
      const d = Math.abs(y - curveY) - 1.8 * (1 - Math.abs(lx) / 30);
      const cov = (1 - smoothstep(-0.8, 0.8, d)) * (1 - smoothstep(18, 24, Math.abs(lx)));
      return cov > 0 ? [48, 60, 102, cov * 0.78] : null;
    });
  }

  return p;
}

function makeEyeWhite(W: number, H: number, side: -1 | 1): RawCanvas {
  const p = createCanvas(W, H);
  const ex = W * 0.5 + side * 42;
  const ey = 280;
  paintRect(p, ex - 30, ey - 24, ex + 30, ey + 24, (x, y) => {
    const d = sdEllipse(x, y, ex, ey + 1, 22, 18);
    const cov = 1 - smoothstep(-1.1, 1.1, d);
    if (cov <= 0) return null;
    const sh = smoothstep(ey + 2, ey - 17, y);
    return [252 - sh * 28, 253 - sh * 22, 255 - sh * 8, cov];
  });
  return p;
}

function makePupil(W: number, H: number, side: -1 | 1): RawCanvas {
  const p = createCanvas(W, H);
  const ex = W * 0.5 + side * 42;
  const ey = 281;
  paintRect(p, ex - 22, ey - 22, ex + 22, ey + 22, (x, y) => {
    const d = sdEllipse(x, y, ex, ey, 14.5, 16);
    const cov = 1 - smoothstep(-1, 1, d);
    if (cov <= 0) return null;

    const grad = clamp01((y - (ey - 14)) / 28);
    let r = 24 + grad * 52;
    let g = 48 + grad * 136;
    let b = 112 + grad * 132;

    const core = 1 - smoothstep(-1, 1, sdEllipse(x, y, ex, ey - 1, 6.2, 7.2));
    r = r * (1 - core * 0.8) + 14 * core * 0.8;
    g = g * (1 - core * 0.8) + 22 * core * 0.8;
    b = b * (1 - core * 0.8) + 52 * core * 0.8;

    const hi1 = 1 - smoothstep(-0.7, 0.7, sdEllipse(x, y, ex - 5.2, ey - 6.2, 4.2, 4.2));
    const hi2 = 1 - smoothstep(-0.7, 0.7, sdEllipse(x, y, ex + 5.5, ey + 6.5, 2.2, 2.2));
    const hi = Math.min(1, hi1 + hi2 * 0.85);
    r = r + (255 - r) * hi;
    g = g + (255 - g) * hi;
    b = b + (255 - b) * hi;

    return [r, g, b, cov];
  });
  return p;
}

function makeEyelid(W: number, H: number, side: -1 | 1): RawCanvas {
  const p = createCanvas(W, H);
  const ex = W * 0.5 + side * 42;
  const ey = 267;
  paintRect(p, ex - 32, ey - 14, ex + 32, ey + 18, (x, y) => {
    const lx = (x - ex) * side;
    const archY = ey + Math.pow(lx / 23, 2) * 10 - (lx > 12 ? (lx - 12) * 0.2 : 0);
    const thick = 4.2 * (1 - smoothstep(14, 27, Math.abs(lx))) + 1.0;
    const d = Math.abs(y - archY) - thick * 0.5;
    const cov = (1 - smoothstep(-0.9, 0.9, d)) * (1 - smoothstep(23, 28, Math.abs(lx)));
    if (cov <= 0) return null;
    return [26, 32, 62, cov];
  });
  return p;
}

function makeMouth(W: number, H: number): RawCanvas {
  const p = createCanvas(W, H);
  const cx = W * 0.5;
  const my = 336;
  paintRect(p, cx - 22, my - 10, cx + 22, my + 16, (x, y) => {
    const lx = x - cx;
    const curveY = my + 5 - Math.pow(lx / 13, 2) * 4.5;
    const d = Math.abs(y - curveY) - 1.35;
    const cov = (1 - smoothstep(-0.8, 0.8, d)) * (1 - smoothstep(10, 14, Math.abs(lx)));
    return cov > 0 ? [184, 96, 98, cov] : null;
  });
  return p;
}

function makeHairFront(W: number, H: number, side: -1 | 1): RawCanvas {
  const p = createCanvas(W, H);
  const cx = W * 0.5;
  paintRect(p, cx - 135, 92, cx + 135, 420, (x, y) => {
    const lx = (x - cx) * side;
    if (lx < -20) return null;

    const dCrown = sdEllipse(x, y, cx, 232, 114, 126);
    const isSideLock = lx > 64;
    const bangEdgeY =
      238 +
      Math.sin((lx + 8) * 0.14) * 10 +
      Math.cos(lx * 0.24) * 6 +
      smoothstep(24, 62, lx) * 18;
    const lockLen = 378 - Math.pow(Math.max(0, lx - 90) / 28, 2) * 30;
    const bottomY = isSideLock
      ? bangEdgeY + (lockLen - bangEdgeY) * smoothstep(64, 78, lx)
      : bangEdgeY;

    const centerGap = -2 + smoothstep(140, 232, y) * 14;
    const outerLimit = 114 + smoothstep(200, 340, y) * 8 - smoothstep(320, 400, y) * 28;
    const dInner = centerGap - lx;
    const dOuterSide = lx - outerLimit;
    const dBottom = y - bottomY;

    const dTop = y < 232 ? dCrown : dOuterSide;
    const d = Math.max(dTop, dBottom, dInner, dOuterSide);
    const cov = 1 - smoothstep(-1.5, 1.5, d);
    if (cov <= 0) return null;

    const shade = clamp01((y - 118) / 240);
    const band = Math.exp(-((y - (188 + Math.sin(lx * 0.05) * 6)) ** 2) / 140) * 0.62;
    const strand = Math.sin(lx * 0.22 + y * 0.012) * 0.5 + 0.5;
    const r = 42 + shade * 16 + strand * 10 + band * 116;
    const g = 58 + shade * 24 + strand * 16 + band * 150;
    const b = 108 + shade * 38 + strand * 26 + band * 145;
    return [r, g, b, cov];
  });
  return p;
}

/**
 * Generates the 13-layer procedural demo portrait with raw RGBA pixel buffers
 * (Node-free, safe for pure browser standalone usage).
 */
export function createDemoProjectRaw(options?: { rigged?: boolean }): RawDemoProjectBundle {
  const W = 512;
  const H = 640;
  const rigged = options?.rigged ?? true;

  const defs: Array<{
    id: string;
    name: string;
    role: SceneNode extends { semanticRole?: infer R } ? R : string;
    drawOrder: number;
    zDepth: number;
    pivot: Vec2;
    cols: number;
    rows: number;
    canvas: RawCanvas;
  }> = [
    { id: "bg_halo", name: "背景光环", role: "bg", drawOrder: 0, zDepth: -0.9, pivot: [0.5, 0.5], cols: 2, rows: 2, canvas: makeBgHalo(W, H) },
    { id: "hair_back", name: "后发", role: "hair_back", drawOrder: 10, zDepth: -0.45, pivot: [0.5, 0.14], cols: 4, rows: 6, canvas: makeHairBack(W, H) },
    { id: "body", name: "身体与水手服", role: "body", drawOrder: 20, zDepth: -0.1, pivot: [0.5, 0.85], cols: 4, rows: 4, canvas: makeBody(W, H) },
    { id: "head", name: "脸部与眉毛", role: "head", drawOrder: 30, zDepth: 0.05, pivot: [0.5, 0.88], cols: 4, rows: 4, canvas: makeHead(W, H) },
    { id: "eye_white_l", name: "左眼白", role: "eye_white_l", drawOrder: 40, zDepth: 0.25, pivot: [0.5, 0.2], cols: 2, rows: 2, canvas: makeEyeWhite(W, H, -1) },
    { id: "eye_white_r", name: "右眼白", role: "eye_white_r", drawOrder: 41, zDepth: 0.25, pivot: [0.5, 0.2], cols: 2, rows: 2, canvas: makeEyeWhite(W, H, 1) },
    { id: "pupil_l", name: "左瞳孔", role: "pupil_l", drawOrder: 50, zDepth: 0.4, pivot: [0.5, 0.5], cols: 2, rows: 2, canvas: makePupil(W, H, -1) },
    { id: "pupil_r", name: "右瞳孔", role: "pupil_r", drawOrder: 51, zDepth: 0.4, pivot: [0.5, 0.5], cols: 2, rows: 2, canvas: makePupil(W, H, 1) },
    { id: "eyelid_l", name: "左睫毛/眼睑", role: "eyelid_l", drawOrder: 60, zDepth: 0.35, pivot: [0.5, 0.5], cols: 3, rows: 2, canvas: makeEyelid(W, H, -1) },
    { id: "eyelid_r", name: "右睫毛/眼睑", role: "eyelid_r", drawOrder: 61, zDepth: 0.35, pivot: [0.5, 0.5], cols: 3, rows: 2, canvas: makeEyelid(W, H, 1) },
    { id: "mouth", name: "嘴巴", role: "mouth", drawOrder: 65, zDepth: 0.22, pivot: [0.5, 0.5], cols: 2, rows: 2, canvas: makeMouth(W, H) },
    { id: "hair_front_l", name: "左前发刘海", role: "hair_front_l", drawOrder: 80, zDepth: 0.6, pivot: [0.65, 0.08], cols: 4, rows: 6, canvas: makeHairFront(W, H, -1) },
    { id: "hair_front_r", name: "右前发刘海", role: "hair_front_r", drawOrder: 81, zDepth: 0.6, pivot: [0.35, 0.08], cols: 4, rows: 6, canvas: makeHairFront(W, H, 1) },
  ];

  const assets: OpenRigProject["assets"] = {};
  const layers: RawDemoLayer[] = [];
  const nodes: SceneNode[] = [];

  for (const def of defs) {
    const t = trimLayer(def.canvas);
    const relPath = `assets/layers/${def.id}.png`;
    layers.push({
      id: def.id,
      width: t.width,
      height: t.height,
      rgba: t.rgba,
    });
    assets[def.id] = {
      path: relPath,
      width: t.width,
      height: t.height,
      trimBox: [t.x, t.y, t.width, t.height],
    };

    let parentId: string | null = null;
    let clipTo: { targetIds: string[]; inverted?: boolean } | undefined;
    if (rigged) {
      if (def.id === "head") parentId = null;
      else if (["eye_white_l", "eye_white_r", "pupil_l", "pupil_r", "eyelid_l", "eyelid_r", "mouth", "hair_front_l", "hair_front_r"].includes(def.id)) {
        parentId = "head";
      }
      if (def.id === "pupil_l") clipTo = { targetIds: ["eye_white_l"] };
      if (def.id === "pupil_r") clipTo = { targetIds: ["eye_white_r"] };
    }

    nodes.push({
      id: def.id,
      type: "mesh",
      name: def.name,
      parentId,
      assetId: def.id,
      semanticRole: rigged ? (def.role as never) : "custom",
      position: [t.x, t.y],
      pivot: rigged ? def.pivot : [0.5, 0.5],
      rotation: 0,
      scale: [1, 1],
      zDepth: rigged ? def.zDepth : 0,
      drawOrder: def.drawOrder,
      opacity: 1,
      visible: true,
      blendMode: "normal",
      ...(clipTo ? { clipTo } : {}),
      meshSpec: { kind: "grid", cols: def.cols, rows: def.rows },
    });
  }

  const parameters: ParameterDef[] = [
    { id: "ParamAngleX", name: "转头 X", min: -30, max: 30, default: 0, group: "头部" },
    { id: "ParamAngleY", name: "转头 Y", min: -30, max: 30, default: 0, group: "头部" },
    { id: "ParamBreath", name: "呼吸", min: 0, max: 1, default: 0, group: "待机" },
    { id: "ParamEyeLOpen", name: "左眼开合", min: 0, max: 1, default: 1, group: "眼部" },
    { id: "ParamEyeROpen", name: "右眼开合", min: 0, max: 1, default: 1, group: "眼部" },
    { id: "ParamMouthOpenY", name: "张嘴", min: 0, max: 1, default: 0, group: "口型" },
    { id: "ParamMouthForm", name: "嘴型", min: -1, max: 1, default: 0, group: "口型" },
    { id: "ParamWind", name: "微风强度", min: -1, max: 1, default: 0, group: "物理" },
  ];

  const modifiers: SmartModifier[] = rigged
    ? [
        {
          id: "mod_breath",
          type: "breath",
          enabled: true,
          bodyIds: ["body"],
          headIds: ["head"],
          amplitudeY: 7,
          scaleAmp: 0.018,
          periodSec: 3.4,
        },
        {
          id: "mod_blink",
          type: "blink",
          enabled: true,
          leftEyeIds: ["eye_white_l", "pupil_l"],
          rightEyeIds: ["eye_white_r", "pupil_r"],
          leftEyelidIds: ["eyelid_l"],
          rightEyelidIds: ["eyelid_r"],
          mode: "squash",
          autoIntervalSec: 3.6,
          blinkDurationSec: 0.18,
        },
        {
          id: "mod_hair_sway",
          type: "hair_sway",
          enabled: true,
          targetIds: ["hair_back", "hair_front_l", "hair_front_r"],
          anchorEdge: "top",
          amplitudePx: 26,
          stiffness: 24,
          damping: 3.8,
          windStrength: 0.55,
          phaseOffset: 0,
          cols: 3,
          rows: 4,
        },
        {
          id: "mod_head_parallax",
          type: "head_parallax",
          enabled: true,
          headNodeId: "head",
          affectedIds: [
            "hair_back",
            "eye_white_l",
            "eye_white_r",
            "eyelid_l",
            "eyelid_r",
            "mouth",
            "hair_front_l",
            "hair_front_r",
          ],
          rangeX: 18,
          rangeY: 11,
          tiltDeg: 5.5,
          pupilIds: ["pupil_l", "pupil_r"],
          pupilRangePx: 11,
        },
        {
          id: "mod_lip_sync",
          type: "lip_sync",
          enabled: true,
          mouthIds: ["mouth"],
          jawIds: [],
          openScaleY: 1.65,
          openOffsetY: 4,
          smileScaleX: 1.14,
          smileOffsetY: -2.5,
          jawDropPx: 6,
        },
      ]
    : [];

  const presets: OpenRigProject["presets"] = {
    default: {
      ParamAngleX: 0,
      ParamAngleY: 0,
      ParamBreath: 0,
      ParamEyeLOpen: 1,
      ParamEyeROpen: 1,
      ParamMouthOpenY: 0,
      ParamMouthForm: 0,
      ParamWind: 0,
    },
    blink: {
      ParamAngleX: 0,
      ParamAngleY: 0,
      ParamBreath: 0.1,
      ParamEyeLOpen: 0,
      ParamEyeROpen: 0,
      ParamWind: 0,
    },
    look_left: {
      ParamAngleX: -28,
      ParamAngleY: 6,
      ParamBreath: 0.15,
      ParamEyeLOpen: 1,
      ParamEyeROpen: 1,
      ParamWind: -0.2,
    },
    look_right: {
      ParamAngleX: 28,
      ParamAngleY: -4,
      ParamBreath: 0.15,
      ParamEyeLOpen: 1,
      ParamEyeROpen: 1,
      ParamWind: 0.2,
    },
    breath_peak: {
      ParamAngleX: 4,
      ParamAngleY: -10,
      ParamBreath: 1,
      ParamEyeLOpen: 1,
      ParamEyeROpen: 1,
      ParamWind: 0.1,
    },
    wind_sway: {
      ParamAngleX: 14,
      ParamAngleY: 4,
      ParamBreath: 0.5,
      ParamEyeLOpen: 1,
      ParamEyeROpen: 1,
      ParamWind: 1,
    },
    smile: {
      ParamMouthForm: 1,
      ParamMouthOpenY: 0.25,
      ParamEyeLOpen: 0.85,
      ParamEyeROpen: 0.85,
    },
  };

  const project: OpenRigProject = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      name: rigged ? "OpenRig 演示立绘（晴音）" : "OpenRig 未绑定样例立绘",
      author: "OpenRig Procedural Generator",
      canvas: { width: W, height: H },
    },
    assets,
    parameters,
    nodes,
    keyforms: [],
    modifiers,
    physics: [],
    glue: [],
    presets,
  };

  return { project, layers };
}
