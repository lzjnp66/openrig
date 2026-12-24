import { AssetDef, MeshNode, MeshSpec } from "@openrig/spec";

export function getMeshVertexCount(meshSpec: MeshSpec): number {
  if (meshSpec.kind === "grid") {
    return (Math.max(1, meshSpec.cols) + 1) * (Math.max(1, meshSpec.rows) + 1);
  }
  return Math.floor(meshSpec.vertices.length / 2);
}

export interface MeshData {
  vertices: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
  width: number;
  height: number;
}

export interface MeshGenerator {
  readonly kind: string;
  generate(node: MeshNode, asset: AssetDef): MeshData;
}

export class GridMeshGenerator implements MeshGenerator {
  readonly kind = "grid";

  generate(node: MeshNode, asset: AssetDef): MeshData {
    const w = asset.width;
    const h = asset.height;

    if (node.meshSpec.kind === "custom") {
      return {
        vertices: new Float32Array(node.meshSpec.vertices),
        uvs: new Float32Array(node.meshSpec.uvs),
        indices: new Uint16Array(node.meshSpec.triangles),
        width: w,
        height: h,
      };
    }

    const cols = Math.max(1, node.meshSpec.cols);
    const rows = Math.max(1, node.meshSpec.rows);
    const vxCount = (cols + 1) * (rows + 1);
    const vertices = new Float32Array(vxCount * 2);
    const uvs = new Float32Array(vxCount * 2);
    const indices = new Uint16Array(cols * rows * 6);

    let vi = 0;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        vertices[vi] = u * w;
        vertices[vi + 1] = v * h;
        uvs[vi] = u;
        uvs[vi + 1] = v;
        vi += 2;
      }
    }

    let ii = 0;
    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * stride + c;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        indices[ii++] = a;
        indices[ii++] = b;
        indices[ii++] = e;
        indices[ii++] = a;
        indices[ii++] = e;
        indices[ii++] = d;
      }
    }

    return { vertices, uvs, indices, width: w, height: h };
  }
}

export * from "./contour-mesh.js";

export const defaultMeshGenerator = new GridMeshGenerator();
