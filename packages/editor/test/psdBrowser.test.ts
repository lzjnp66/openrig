import { describe, expect, it } from "vitest";
import { STANDARD_IMPORT_PARAM_IDS } from "@openrig/importers/psd-common";
import { validateProject } from "@openrig/spec";
import { BrowserPsdLayerLike, buildBrowserPsdBundle } from "../src/psdBrowser.js";

function mockCanvas(width = 32, height = 32) {
  return {
    width,
    height,
    toDataURL: () => "data:image/png;base64,MOCK",
  };
}

describe("@openrig/editor psdBrowser group-scoped clipping parity", () => {
  it("isolates clipping per group, handles clipped groups, propagates opacity/hidden, and emits all 11 standard params", () => {
    const layers: BrowserPsdLayerLike[] = [
      {
        name: "GroupA",
        opacity: 0.5,
        children: [
          {
            name: "baseA",
            opacity: 0.6,
            left: 0,
            top: 0,
            canvas: mockCanvas(),
          },
        ],
      },
      {
        name: "GroupB",
        children: [
          {
            name: "firstB",
            clipping: true,
            left: 10,
            top: 10,
            canvas: mockCanvas(),
          },
          {
            name: "baseB",
            left: 12,
            top: 12,
            canvas: mockCanvas(),
          },
          {
            name: "shadeB",
            clipping: true,
            left: 14,
            top: 14,
            canvas: mockCanvas(),
          },
          {
            name: "HiddenSub",
            hidden: true,
            children: [
              {
                name: "hiddenLeaf",
                clipping: true,
                left: 15,
                top: 15,
                canvas: mockCanvas(),
              },
            ],
          },
        ],
      },
      {
        name: "ClippedGroup",
        clipping: true,
        children: [
          {
            name: "groupShade",
            left: 16,
            top: 16,
            canvas: mockCanvas(),
          },
        ],
      },
    ];

    const bundle = buildBrowserPsdBundle({ width: 256, height: 256, children: layers }, "BrowserScoped");
    expect(validateProject(bundle.project).ok).toBe(true);
    expect(bundle.project.parameters.map((p) => p.id)).toEqual([...STANDARD_IMPORT_PARAM_IDS]);
    expect(bundle.project.parameters).toHaveLength(11);

    const byName = new Map(bundle.project.nodes.map((n) => [n.name, n]));
    const baseA = byName.get("baseA");
    const firstB = byName.get("firstB");
    const baseB = byName.get("baseB");
    const shadeB = byName.get("shadeB");
    const hiddenLeaf = byName.get("hiddenLeaf");
    const groupShade = byName.get("groupShade");

    expect(baseA?.type === "mesh" && baseA.opacity).toBeCloseTo(0.3, 4);
    expect(firstB?.type === "mesh" && firstB.clipTo).toBeUndefined();
    expect(shadeB?.type === "mesh" && shadeB.clipTo?.targetIds).toEqual([baseB!.id]);
    expect(hiddenLeaf?.type === "mesh" && hiddenLeaf.visible).toBe(false);
    expect(hiddenLeaf?.type === "mesh" && hiddenLeaf.clipTo).toBeUndefined();
    expect(groupShade?.type === "mesh" && groupShade.clipTo?.targetIds).toEqual([
      firstB!.id,
      baseB!.id,
      shadeB!.id,
      hiddenLeaf!.id,
    ]);
  });
});
