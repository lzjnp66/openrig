export interface AtlasRectInput {
  id: string;
  width: number;
  height: number;
}

export interface AtlasPlacement {
  id: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface AtlasPageLayout {
  index: number;
  width: number;
  height: number;
  placements: AtlasPlacement[];
}

export interface AtlasPackOptions {
  maxSize?: number;
  padding?: number;
  powerOfTwo?: boolean;
}

export interface AtlasPackResult {
  pages: AtlasPageLayout[];
  placements: Record<string, AtlasPlacement>;
  oversized: string[];
  maxSize: number;
  padding: number;
}

export interface RenderBatchItem {
  id: string;
  textureKey: string;
  blendMode: "normal" | "multiply" | "screen" | "add";
  maskKey: string;
  maskTargetIds: string[];
  invertMask: boolean;
  opacity: number;
  multiplyColor: readonly [number, number, number, number];
  screenColor: readonly [number, number, number, number];
  vertexCount: number;
}

export interface PlannedRenderBatch {
  textureKey: string;
  blendMode: "normal" | "multiply" | "screen" | "add";
  maskKey: string;
  maskTargetIds: string[];
  invertMask: boolean;
  opacity: number;
  multiplyColor: readonly [number, number, number, number];
  screenColor: readonly [number, number, number, number];
  itemIndices: number[];
  totalVertices: number;
}

interface FreeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface WorkingPage {
  index: number;
  freeRects: FreeRect[];
  placements: Array<{ id: string; x: number; y: number; width: number; height: number }>;
  usedW: number;
  usedH: number;
}

const DEFAULT_MUL: readonly [number, number, number, number] = [1, 1, 1, 1];
const DEFAULT_SCR: readonly [number, number, number, number] = [0, 0, 0, 0];

function nextPowerOfTwo(v: number): number {
  let n = 1;
  const target = Math.max(1, Math.ceil(v));
  while (n < target) n <<= 1;
  return n;
}

function rectContains(outer: FreeRect, inner: FreeRect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

function splitFreeRect(free: FreeRect, used: FreeRect): FreeRect[] | null {
  if (
    used.x >= free.x + free.width ||
    used.x + used.width <= free.x ||
    used.y >= free.y + free.height ||
    used.y + used.height <= free.y
  ) {
    return null;
  }

  const out: FreeRect[] = [];
  if (used.x > free.x) {
    out.push({ x: free.x, y: free.y, width: used.x - free.x, height: free.height });
  }
  if (used.x + used.width < free.x + free.width) {
    out.push({
      x: used.x + used.width,
      y: free.y,
      width: free.x + free.width - (used.x + used.width),
      height: free.height,
    });
  }
  if (used.y > free.y) {
    out.push({ x: free.x, y: free.y, width: free.width, height: used.y - free.y });
  }
  if (used.y + used.height < free.y + free.height) {
    out.push({
      x: free.x,
      y: used.y + used.height,
      width: free.width,
      height: free.y + free.height - (used.y + used.height),
    });
  }
  return out;
}

function pruneFreeRects(rects: FreeRect[]): FreeRect[] {
  const keep = new Array<boolean>(rects.length).fill(true);
  for (let i = 0; i < rects.length; i++) {
    if (!keep[i]) continue;
    for (let j = i + 1; j < rects.length; j++) {
      if (!keep[j]) continue;
      if (rectContains(rects[i], rects[j])) {
        keep[j] = false;
      } else if (rectContains(rects[j], rects[i])) {
        keep[i] = false;
        break;
      }
    }
  }
  const out: FreeRect[] = [];
  for (let i = 0; i < rects.length; i++) {
    if (keep[i]) out.push(rects[i]);
  }
  return out;
}

function findBestShortSideFit(
  freeRects: FreeRect[],
  pw: number,
  ph: number,
): { x: number; y: number; shortFit: number; longFit: number } | null {
  let best: { x: number; y: number; shortFit: number; longFit: number } | null = null;
  for (const r of freeRects) {
    if (r.width < pw || r.height < ph) continue;
    const leftoverH = r.width - pw;
    const leftoverV = r.height - ph;
    const shortFit = Math.min(leftoverH, leftoverV);
    const longFit = Math.max(leftoverH, leftoverV);
    if (
      !best ||
      shortFit < best.shortFit ||
      (shortFit === best.shortFit &&
        (longFit < best.longFit ||
          (longFit === best.longFit &&
            (r.y < best.y || (r.y === best.y && r.x < best.x)))))
    ) {
      best = { x: r.x, y: r.y, shortFit, longFit };
    }
  }
  return best;
}

function placeOnPage(
  page: WorkingPage,
  id: string,
  width: number,
  height: number,
  padding: number,
  placedX: number,
  placedY: number,
  pw: number,
  ph: number,
): void {
  const used: FreeRect = { x: placedX, y: placedY, width: pw, height: ph };
  const nextFree: FreeRect[] = [];
  for (const free of page.freeRects) {
    const splits = splitFreeRect(free, used);
    if (splits === null) {
      nextFree.push(free);
    } else {
      for (const s of splits) {
        if (s.width > 0 && s.height > 0) nextFree.push(s);
      }
    }
  }
  page.freeRects = pruneFreeRects(nextFree);
  const contentX = placedX + padding;
  const contentY = placedY + padding;
  page.placements.push({ id, x: contentX, y: contentY, width, height });
  page.usedW = Math.max(page.usedW, placedX + pw);
  page.usedH = Math.max(page.usedH, placedY + ph);
}

/**
 * Deterministically packs rectangular textures into one or more atlas pages using
 * MaxRects Best-Short-Side-Fit (BSSF). Items exceeding `maxSize` (with padding)
 * are returned in `oversized` for standalone texture fallback.
 */
export function packTextureAtlas(
  items: AtlasRectInput[],
  options?: AtlasPackOptions,
): AtlasPackResult {
  const maxSize = Math.max(16, Math.floor(options?.maxSize ?? 2048));
  const padding = Math.max(0, Math.floor(options?.padding ?? 2));
  const powerOfTwo = options?.powerOfTwo ?? true;

  const sorted = items
    .filter((item) => item.width > 0 && item.height > 0)
    .map((item) => ({
      id: item.id,
      width: Math.ceil(item.width),
      height: Math.ceil(item.height),
    }))
    .sort((a, b) => {
      const maxDiff = Math.max(b.width, b.height) - Math.max(a.width, a.height);
      if (maxDiff !== 0) return maxDiff;
      const areaDiff = b.width * b.height - a.width * a.height;
      if (areaDiff !== 0) return areaDiff;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  const workingPages: WorkingPage[] = [];
  const oversized: string[] = [];

  for (const item of sorted) {
    const pw = item.width + padding * 2;
    const ph = item.height + padding * 2;
    if (pw > maxSize || ph > maxSize) {
      oversized.push(item.id);
      continue;
    }

    let bestPage: WorkingPage | null = null;
    let bestFit: { x: number; y: number; shortFit: number; longFit: number } | null = null;

    for (const page of workingPages) {
      const fit = findBestShortSideFit(page.freeRects, pw, ph);
      if (!fit) continue;
      if (
        !bestFit ||
        fit.shortFit < bestFit.shortFit ||
        (fit.shortFit === bestFit.shortFit && fit.longFit < bestFit.longFit)
      ) {
        bestFit = fit;
        bestPage = page;
      }
    }

    if (!bestPage || !bestFit) {
      const newPage: WorkingPage = {
        index: workingPages.length,
        freeRects: [{ x: 0, y: 0, width: maxSize, height: maxSize }],
        placements: [],
        usedW: 0,
        usedH: 0,
      };
      workingPages.push(newPage);
      bestPage = newPage;
      bestFit = { x: 0, y: 0, shortFit: 0, longFit: 0 };
    }

    placeOnPage(
      bestPage,
      item.id,
      item.width,
      item.height,
      padding,
      bestFit.x,
      bestFit.y,
      pw,
      ph,
    );
  }

  const pages: AtlasPageLayout[] = [];
  const placements: Record<string, AtlasPlacement> = {};

  for (const wp of workingPages) {
    const pageW = powerOfTwo
      ? Math.min(maxSize, nextPowerOfTwo(wp.usedW))
      : Math.min(maxSize, Math.max(1, wp.usedW));
    const pageH = powerOfTwo
      ? Math.min(maxSize, nextPowerOfTwo(wp.usedH))
      : Math.min(maxSize, Math.max(1, wp.usedH));

    const finalized: AtlasPlacement[] = wp.placements.map((p) => {
      const entry: AtlasPlacement = {
        id: p.id,
        page: wp.index,
        x: p.x,
        y: p.y,
        width: p.width,
        height: p.height,
        u0: p.x / pageW,
        v0: p.y / pageH,
        u1: (p.x + p.width) / pageW,
        v1: (p.y + p.height) / pageH,
      };
      placements[p.id] = entry;
      return entry;
    });

    pages.push({
      index: wp.index,
      width: pageW,
      height: pageH,
      placements: finalized,
    });
  }

  return { pages, placements, oversized, maxSize, padding };
}

/**
 * Linearly remaps normalized [0, 1] UVs into an atlas sub-rectangle without mutating `uvs`.
 */
export function remapUvsToAtlas(
  uvs: Float32Array,
  placement: AtlasPlacement,
  out?: Float32Array,
): Float32Array {
  const dst = out && out.length >= uvs.length ? out : new Float32Array(uvs.length);
  const du = placement.u1 - placement.u0;
  const dv = placement.v1 - placement.v0;
  for (let i = 0; i < uvs.length; i += 2) {
    dst[i] = placement.u0 + uvs[i] * du;
    dst[i + 1] = placement.v0 + uvs[i + 1] * dv;
  }
  return out && out.length >= uvs.length ? dst.subarray(0, uvs.length) : dst;
}

/**
 * Pure TS reference matching `FRAG_MESH_SRC` premultiplied-alpha safe multiply + screen tinting.
 * Never divides by alpha, so transparent pixels remain strictly zero.
 */
export function applyPremultipliedTint(
  premulRgba: readonly [number, number, number, number],
  multiplyColor: readonly [number, number, number, number] = DEFAULT_MUL,
  screenColor: readonly [number, number, number, number] = DEFAULT_SCR,
  opacity = 1,
  maskFactor = 1,
): [number, number, number, number] {
  const a = premulRgba[3];
  const rMul = premulRgba[0] * multiplyColor[0];
  const gMul = premulRgba[1] * multiplyColor[1];
  const bMul = premulRgba[2] * multiplyColor[2];
  const rScr = rMul + screenColor[0] * Math.max(0, a - rMul);
  const gScr = gMul + screenColor[1] * Math.max(0, a - gMul);
  const bScr = bMul + screenColor[2] * Math.max(0, a - bMul);
  const scale = multiplyColor[3] * opacity * maskFactor;
  return [rScr * scale, gScr * scale, bScr * scale, a * scale];
}

function colorEqual(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
): boolean {
  return (
    Math.abs(a[0] - b[0]) <= 1e-6 &&
    Math.abs(a[1] - b[1]) <= 1e-6 &&
    Math.abs(a[2] - b[2]) <= 1e-6 &&
    Math.abs(a[3] - b[3]) <= 1e-6
  );
}

/**
 * Merges strictly adjacent items sharing identical GPU render state without reordering drawOrder.
 */
export function planRenderBatches(
  items: RenderBatchItem[],
  maxVerticesPerBatch = 65535,
): PlannedRenderBatch[] {
  const batches: PlannedRenderBatch[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const prev = batches.length > 0 ? batches[batches.length - 1] : null;
    if (
      prev &&
      prev.textureKey === item.textureKey &&
      prev.blendMode === item.blendMode &&
      prev.maskKey === item.maskKey &&
      prev.invertMask === item.invertMask &&
      Math.abs(prev.opacity - item.opacity) <= 1e-6 &&
      colorEqual(prev.multiplyColor, item.multiplyColor) &&
      colorEqual(prev.screenColor, item.screenColor) &&
      prev.totalVertices + item.vertexCount <= maxVerticesPerBatch
    ) {
      prev.itemIndices.push(i);
      prev.totalVertices += item.vertexCount;
    } else {
      batches.push({
        textureKey: item.textureKey,
        blendMode: item.blendMode,
        maskKey: item.maskKey,
        maskTargetIds: item.maskTargetIds,
        invertMask: item.invertMask,
        opacity: item.opacity,
        multiplyColor: item.multiplyColor,
        screenColor: item.screenColor,
        itemIndices: [i],
        totalVertices: item.vertexCount,
      });
    }
  }
  return batches;
}
