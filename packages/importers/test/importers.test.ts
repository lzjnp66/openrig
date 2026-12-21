import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writePsdBuffer } from "ag-psd";
import { validateProject } from "@openrig/spec";
import { describe, expect, it } from "vitest";
import { importPsdToProject } from "../src/index.js";

function makeSolidImageData(w: number, h: number, r: number, g: number, b: number, a = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { width: w, height: h, data };
}

describe("@openrig/importers", () => {
  it("round-trips a synthetic PSD with clipping layers and labeled overview", () => {
    const tmp = mkdtempSync(join(tmpdir(), "openrig-psd-test-"));
    try {
      const psdPath = join(tmp, "sample.psd");
      const outDir = join(tmp, "proj");
      const buf = writePsdBuffer({
        width: 128,
        height: 128,
        children: [
          {
            name: "eye_white",
            left: 20,
            top: 30,
            imageData: makeSolidImageData(40, 24, 255, 255, 255) as unknown as ImageData,
          },
          {
            name: "pupil",
            left: 30,
            top: 32,
            clipping: true,
            imageData: makeSolidImageData(16, 16, 30, 110, 220) as unknown as ImageData,
          },
        ],
      });
      writeFileSync(psdPath, buf);

      const res = importPsdToProject(psdPath, outDir);
      expect(res.layerCount).toBe(2);
      expect(existsSync(res.rigPath)).toBe(true);
      expect(existsSync(res.overviewPath)).toBe(true);
      expect(readFileSync(res.overviewPath).length).toBeGreaterThan(200);

      const pupil = res.project.nodes[1];
      expect(pupil.type).toBe("mesh");
      if (pupil.type === "mesh") {
        expect(pupil.clipTo?.targetIds).toEqual([res.project.nodes[0].id]);
        expect(pupil.position).toEqual([30, 32]);
      }

      const valid = validateProject(res.project);
      expect(valid.ok).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
