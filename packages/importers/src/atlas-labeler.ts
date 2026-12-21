import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PNG } from "pngjs";

export interface OverviewLayerItem {
  index: number;
  id: string;
  name: string;
  png: PNG;
}

// Compact crisp 5x7 ASCII bitmap glyphs for labels
const FONT_5X7: Record<string, string[]> = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  "#": ["01010", "01010", "11111", "01010", "11111", "01010", "01010"],
  "_": ["00000", "00000", "00000", "00000", "00000", "00000", "11111"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11100", "10010", "10001", "10001", "10001", "10010", "11100"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
};

function setPx(png: PNG, x: number, y: number, r: number, g: number, b: number, a = 255): void {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) return;
  const i = (y * png.width + x) * 4;
  png.data[i] = r;
  png.data[i + 1] = g;
  png.data[i + 2] = b;
  png.data[i + 3] = a;
}

function fillRect(png: PNG, x: number, y: number, w: number, h: number, r: number, g: number, b: number): void {
  for (let py = y; py < y + h; py++) {
    for (let px = x; px < x + w; px++) setPx(png, px, py, r, g, b);
  }
}

function strokeRect(png: PNG, x: number, y: number, w: number, h: number, r: number, g: number, b: number): void {
  for (let px = x; px < x + w; px++) {
    setPx(png, px, y, r, g, b);
    setPx(png, px, y + h - 1, r, g, b);
  }
  for (let py = y; py < y + h; py++) {
    setPx(png, x, py, r, g, b);
    setPx(png, x + w - 1, py, r, g, b);
  }
}

function drawText(png: PNG, text: string, x: number, y: number, r: number, g: number, b: number, scale = 1): void {
  let cursor = x;
  for (const ch of text.toUpperCase()) {
    const glyph = FONT_5X7[ch] ?? FONT_5X7["?"];
    const rows = glyph ?? ["11110", "00001", "00110", "00100", "00000", "00100", "00000"];
    for (let gy = 0; gy < rows.length; gy++) {
      for (let gx = 0; gx < rows[gy].length; gx++) {
        if (rows[gy][gx] === "1") {
          fillRect(png, cursor + gx * scale, y + gy * scale, scale, scale, r, g, b);
        }
      }
    }
    cursor += 6 * scale;
  }
}

/**
 * Generates a numbered checkerboard overview image (`labeled_overview.png`)
 * so vision-capable AI Agents can visually identify unlabelled layers.
 */
export function generateLabeledOverview(
  items: OverviewLayerItem[],
  outputPath: string,
): { width: number; height: number } {
  const tileW = 192;
  const tileH = 192;
  const headerH = 26;
  const cols = Math.min(4, Math.max(1, items.length));
  const rows = Math.max(1, Math.ceil(items.length / cols));
  const pad = 12;

  const width = cols * tileW + (cols + 1) * pad;
  const height = rows * (tileH + headerH) + (rows + 1) * pad;
  const sheet = new PNG({ width, height });
  fillRect(sheet, 0, 0, width, height, 20, 22, 25);

  items.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = pad + col * (tileW + pad);
    const oy = pad + row * (tileH + headerH + pad);

    // Header
    fillRect(sheet, ox, oy, tileW, headerH, 28, 31, 36);
    const numStr = `#${String(item.index).padStart(2, "0")}`;
    const label = `${numStr} ${item.id}`.slice(0, 28);
    drawText(sheet, label, ox + 8, oy + 9, 56, 189, 248, 1);

    // Checkerboard background inside tile
    const ty = oy + headerH;
    for (let y = 0; y < tileH; y++) {
      for (let x = 0; x < tileW; x++) {
        const dark = ((x >> 4) + (y >> 4)) % 2 === 0;
        const v = dark ? 26 : 36;
        setPx(sheet, ox + x, ty + y, v, v + 2, v + 6);
      }
    }

    // Fit layer image into tile with margin
    const inner = tileW - 16;
    const scale = Math.min(inner / Math.max(1, item.png.width), (tileH - 16) / Math.max(1, item.png.height));
    const drawW = Math.max(1, Math.round(item.png.width * scale));
    const drawH = Math.max(1, Math.round(item.png.height * scale));
    const dx = ox + Math.round((tileW - drawW) / 2);
    const dy = ty + Math.round((tileH - drawH) / 2);

    for (let py = 0; py < drawH; py++) {
      const sy = Math.min(item.png.height - 1, Math.floor(py / scale));
      for (let px = 0; px < drawW; px++) {
        const sx = Math.min(item.png.width - 1, Math.floor(px / scale));
        const si = (sy * item.png.width + sx) * 4;
        const sa = item.png.data[si + 3] / 255;
        if (sa <= 0.01) continue;
        const di = ((dy + py) * width + (dx + px)) * 4;
        sheet.data[di] = Math.round(item.png.data[si] * sa + sheet.data[di] * (1 - sa));
        sheet.data[di + 1] = Math.round(item.png.data[si + 1] * sa + sheet.data[di + 1] * (1 - sa));
        sheet.data[di + 2] = Math.round(item.png.data[si + 2] * sa + sheet.data[di + 2] * (1 - sa));
        sheet.data[di + 3] = 255;
      }
    }

    strokeRect(sheet, ox, oy, tileW, tileH + headerH, 46, 51, 61);
  });

  const abs = resolve(outputPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, PNG.sync.write(sheet));
  return { width, height };
}
