export interface ContourMeshOptions {
  /** Interior grid divisions per axis (default 8, clamped 2..48) */
  density?: number;
  /** Minimum alpha value 1..255 considered opaque (default 16) */
  alphaThreshold?: number;
  /** Expansion in pixels around the opaque silhouette (default 2, clamped 0..32) */
  paddingPx?: number;
}

export interface ContourMeshResult {
  vertices: number[];
  uvs: number[];
  triangles: number[];
  vertexCount: number;
  triangleCount: number;
  contourParams: {
    density: number;
    alphaThreshold: number;
    paddingPx: number;
  };
}

interface Pt {
  x: number;
  y: number;
}

interface Tri {
  a: number;
  b: number;
  c: number;
  ux: number;
  uy: number;
  r2: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function buildFallbackGrid(
  width: number,
  height: number,
  contourParams: { density: number; alphaThreshold: number; paddingPx: number },
): ContourMeshResult {
  const cols = 2;
  const rows = 2;
  const vertices: number[] = [];
  const uvs: number[] = [];
  const triangles: number[] = [];

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      vertices.push(u * width, v * height);
      uvs.push(u, v);
    }
  }

  const stride = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * stride + c;
      const b = a + 1;
      const d = a + stride;
      const e = d + 1;
      triangles.push(a, b, e, a, e, d);
    }
  }

  return {
    vertices,
    uvs,
    triangles,
    vertexCount: vertices.length / 2,
    triangleCount: triangles.length / 3,
    contourParams,
  };
}

/**
 * Exact 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher).
 */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;

  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

function dilateMask(
  opaque: Uint8Array,
  width: number,
  height: number,
  paddingPx: number,
): Uint8Array {
  if (paddingPx <= 0) return opaque;

  const INF = 1e20;
  const distSq = new Float64Array(width * height);
  for (let i = 0; i < opaque.length; i++) {
    distSq[i] = opaque[i] ? 0 : INF;
  }

  const maxDim = Math.max(width, height);
  const f = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);

  // Column pass
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = distSq[y * width + x];
    edt1d(f, height, d, v, z);
    for (let y = 0; y < height; y++) distSq[y * width + x] = d[y];
  }

  // Row pass
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) f[x] = distSq[rowOff + x];
    edt1d(f, width, d, v, z);
    for (let x = 0; x < width; x++) distSq[rowOff + x] = d[x];
  }

  const r2 = paddingPx * paddingPx + 1e-6;
  const dilated = new Uint8Array(width * height);
  for (let i = 0; i < dilated.length; i++) {
    dilated[i] = distSq[i] <= r2 ? 1 : 0;
  }
  return dilated;
}

function makeCircumcircle(pts: Pt[], a: number, b: number, c: number): Tri | null {
  const ax = pts[a].x;
  const ay = pts[a].y;
  const dx1 = pts[b].x - ax;
  const dy1 = pts[b].y - ay;
  const dx2 = pts[c].x - ax;
  const dy2 = pts[c].y - ay;
  const orient = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(orient) < 1e-12) return null;

  const d1 = dx1 * dx1 + dy1 * dy1;
  const d2 = dx2 * dx2 + dy2 * dy2;
  const ux = ax + (dy2 * d1 - dy1 * d2) / (2 * orient);
  const uy = ay + (dx1 * d2 - dx2 * d1) / (2 * orient);
  const rx = ax - ux;
  const ry = ay - uy;
  return { a, b, c, ux, uy, r2: rx * rx + ry * ry };
}

function inCircumcircle(tri: Tri, pt: Pt): boolean {
  const dx = pt.x - tri.ux;
  const dy = pt.y - tri.uy;
  return dx * dx + dy * dy < tri.r2 - 1e-9;
}

function deduplicatePoints(raw: Pt[], minDist = 1e-3): Pt[] {
  const minDistSq = minDist * minDist;
  const out: Pt[] = [];
  for (const p of raw) {
    let dup = false;
    for (let i = 0; i < out.length; i++) {
      const dx = p.x - out[i].x;
      const dy = p.y - out[i].y;
      if (dx * dx + dy * dy <= minDistSq) {
        dup = true;
        break;
      }
    }
    if (!dup) out.push(p);
  }
  return out;
}

/**
 * Generates an alpha-aware Delaunay contour mesh from raw RGBA pixel data.
 * Pure TypeScript / Node-free so it runs identically in browsers and Node.
 */
export function generateContourMeshFromRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options?: ContourMeshOptions,
): ContourMeshResult {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`Invalid image dimensions: ${width}x${height}`);
  }
  const expectedBytes = width * height * 4;
  if (rgba.length < expectedBytes) {
    throw new RangeError(
      `RGBA buffer too small: expected at least ${expectedBytes} bytes for ${width}x${height}, got ${rgba.length}`,
    );
  }

  const density = clamp(Math.round(options?.density ?? 8), 2, 48);
  const alphaThreshold = clamp(Math.round(options?.alphaThreshold ?? 16), 1, 255);
  const paddingPx = clamp(options?.paddingPx ?? 2, 0, 32);
  const contourParams = { density, alphaThreshold, paddingPx };

  const opaque = new Uint8Array(width * height);
  let opaqueCount = 0;
  for (let i = 0; i < width * height; i++) {
    if (rgba[i * 4 + 3] >= alphaThreshold) {
      opaque[i] = 1;
      opaqueCount++;
    }
  }

  if (opaqueCount < 3) {
    return buildFallbackGrid(width, height, contourParams);
  }

  const dilated = dilateMask(opaque, width, height, paddingPx);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      if (dilated[rowOff + x]) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return buildFallbackGrid(width, height, contourParams);
  }

  const bx0 = minX;
  const by0 = minY;
  const bx1 = maxX + 1;
  const by1 = maxY + 1;
  const bboxW = bx1 - bx0;
  const bboxH = by1 - by0;

  // Extract boundary contour points of dilated mask
  const boundaryCandidates: Pt[] = [];
  let topExtreme: Pt | null = null;
  let bottomExtreme: Pt | null = null;
  let leftExtreme: Pt | null = null;
  let rightExtreme: Pt | null = null;

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (!dilated[y * width + x]) continue;
      const leftEmpty = x === 0 || !dilated[y * width + (x - 1)];
      const rightEmpty = x === width - 1 || !dilated[y * width + (x + 1)];
      const topEmpty = y === 0 || !dilated[(y - 1) * width + x];
      const botEmpty = y === height - 1 || !dilated[(y + 1) * width + x];
      if (!leftEmpty && !rightEmpty && !topEmpty && !botEmpty) continue;

      const px = leftEmpty && !rightEmpty ? x : rightEmpty && !leftEmpty ? x + 1 : x + 0.5;
      const py = topEmpty && !botEmpty ? y : botEmpty && !topEmpty ? y + 1 : y + 0.5;
      const pt: Pt = { x: clamp(px, 0, width), y: clamp(py, 0, height) };
      boundaryCandidates.push(pt);

      if (!topExtreme || pt.y < topExtreme.y) topExtreme = pt;
      if (!bottomExtreme || pt.y > bottomExtreme.y) bottomExtreme = pt;
      if (!leftExtreme || pt.x < leftExtreme.x) leftExtreme = pt;
      if (!rightExtreme || pt.x > rightExtreme.x) rightExtreme = pt;
    }
  }

  const minSpacing = Math.max(2, Math.min(bboxW, bboxH) / (density * 2.2));
  const minSpacingSq = minSpacing * minSpacing;

  const sampledPoints: Pt[] = [];
  const addIfSpaced = (pt: Pt) => {
    for (let i = 0; i < sampledPoints.length; i++) {
      const dx = pt.x - sampledPoints[i].x;
      const dy = pt.y - sampledPoints[i].y;
      if (dx * dx + dy * dy < minSpacingSq) return;
    }
    sampledPoints.push(pt);
  };

  // Seed extreme hull points first
  for (const ext of [topExtreme, bottomExtreme, leftExtreme, rightExtreme]) {
    if (ext) sampledPoints.push(ext);
  }
  for (const pt of boundaryCandidates) {
    addIfSpaced(pt);
  }

  // Seed interior jitter-free grid points inside/near dilated silhouette
  const isInsideDilated = (gx: number, gy: number): boolean => {
    const px = clamp(Math.floor(gx === width ? width - 1 : gx), 0, width - 1);
    const py = clamp(Math.floor(gy === height ? height - 1 : gy), 0, height - 1);
    return dilated[py * width + px] === 1;
  };

  for (let r = 0; r <= density; r++) {
    const gy = by0 + (r / density) * bboxH;
    for (let c = 0; c <= density; c++) {
      const gx = bx0 + (c / density) * bboxW;
      if (isInsideDilated(gx, gy)) {
        sampledPoints.push({ x: clamp(gx, 0, width), y: clamp(gy, 0, height) });
      }
    }
  }

  const pts = deduplicatePoints(sampledPoints, 1e-3);
  if (pts.length < 3) {
    return buildFallbackGrid(width, height, contourParams);
  }

  // Deterministic Bowyer-Watson Delaunay triangulation
  const M = Math.max(width, height) * 16 + 1000;
  const st0: Pt = { x: -M, y: -M };
  const st1: Pt = { x: width + 2 * M, y: -M };
  const st2: Pt = { x: width * 0.5, y: height + 2 * M };

  const allPts = [...pts, st0, st1, st2];
  const stIdx0 = pts.length;
  const stIdx1 = pts.length + 1;
  const stIdx2 = pts.length + 2;

  const superTri = makeCircumcircle(allPts, stIdx0, stIdx1, stIdx2);
  if (!superTri) {
    return buildFallbackGrid(width, height, contourParams);
  }

  let tris: Tri[] = [superTri];

  for (let pi = 0; pi < pts.length; pi++) {
    const p = allPts[pi];
    const bad: Tri[] = [];
    const good: Tri[] = [];

    for (let ti = 0; ti < tris.length; ti++) {
      const tri = tris[ti];
      if (inCircumcircle(tri, p)) bad.push(tri);
      else good.push(tri);
    }

    // Boundary polygon edges (edges appearing only once in bad triangles)
    const edgeCount = new Map<string, [number, number, number]>();
    for (const tri of bad) {
      const edges: [number, number][] = [
        [tri.a, tri.b],
        [tri.b, tri.c],
        [tri.c, tri.a],
      ];
      for (const [u, v] of edges) {
        const key = u < v ? `${u}:${v}` : `${v}:${u}`;
        const existing = edgeCount.get(key);
        if (existing) existing[2]++;
        else edgeCount.set(key, [u, v, 1]);
      }
    }

    tris = good;
    for (const [, [u, v, count]] of edgeCount) {
      if (count === 1) {
        const nt = makeCircumcircle(allPts, u, v, pi);
        if (nt) tris.push(nt);
      }
    }
  }

  // Filter super-triangle vertices, collinear/zero-area triangles, and outside-silhouette triangles
  const validTriangles: number[] = [];
  for (const tri of tris) {
    if (
      tri.a >= stIdx0 ||
      tri.b >= stIdx0 ||
      tri.c >= stIdx0
    ) {
      continue;
    }

    const pa = allPts[tri.a];
    const pb = allPts[tri.b];
    const pc = allPts[tri.c];

    const cross = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x);
    if (Math.abs(cross) < 1e-6) continue;

    const centX = (pa.x + pb.x + pc.x) / 3;
    const centY = (pa.y + pb.y + pc.y) / 3;
    const cx = clamp(Math.floor(centX), 0, width - 1);
    const cy = clamp(Math.floor(centY), 0, height - 1);
    if (!dilated[cy * width + cx]) continue;

    // Enforce consistent positive cross-product winding
    if (cross > 0) {
      validTriangles.push(tri.a, tri.b, tri.c);
    } else {
      validTriangles.push(tri.a, tri.c, tri.b);
    }
  }

  if (validTriangles.length === 0) {
    return buildFallbackGrid(width, height, contourParams);
  }

  // Compact used vertices
  const remap = new Int32Array(pts.length).fill(-1);
  const vertices: number[] = [];
  const uvs: number[] = [];
  const triangles: number[] = [];
  let nextIdx = 0;

  for (let i = 0; i < validTriangles.length; i++) {
    const oldIdx = validTriangles[i];
    let mapped = remap[oldIdx];
    if (mapped < 0) {
      mapped = nextIdx++;
      remap[oldIdx] = mapped;
      const pt = pts[oldIdx];
      vertices.push(pt.x, pt.y);
      uvs.push(pt.x / width, pt.y / height);
    }
    triangles.push(mapped);
  }

  return {
    vertices,
    uvs,
    triangles,
    vertexCount: nextIdx,
    triangleCount: triangles.length / 3,
    contourParams,
  };
}
