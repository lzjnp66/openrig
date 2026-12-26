import { EvaluatedFrame, EvaluatedMesh } from "@openrig/core";
import {
  AtlasPackResult,
  AtlasPlacement,
  packTextureAtlas,
  planRenderBatches,
  remapUvsToAtlas,
  RenderBatchItem,
} from "./atlas.js";

export const VERT_SRC = `#version 300 es
precision highp float;
in vec2 a_pos;
in vec2 a_uv;
uniform vec2 u_resolution;
uniform vec2 u_frameSize;
uniform vec2 u_pan;
uniform float u_zoom;
out vec2 v_uv;
out vec2 v_screenUv;

void main() {
  vec2 viewPos = (a_pos - u_frameSize * 0.5) * u_zoom + u_resolution * 0.5 + u_pan;
  vec2 ndc = (viewPos / u_resolution) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  v_uv = a_uv;
  v_screenUv = gl_Position.xy * 0.5 + 0.5;
}
`;

export const FRAG_MESH_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_screenUv;
uniform sampler2D u_tex;
uniform sampler2D u_mask;
uniform float u_opacity;
uniform int u_useMask;
uniform int u_invertMask;
uniform int u_maskPass;
uniform vec4 u_multiplyColor;
uniform vec4 u_screenColor;
out vec4 outColor;

void main() {
  vec4 c = texture(u_tex, v_uv);
  // Texture is uploaded with UNPACK_PREMULTIPLY_ALPHA_WEBGL = true
  if (u_maskPass == 1) {
    float a = c.a * u_opacity * u_multiplyColor.a;
    outColor = vec4(a, a, a, a);
    return;
  }
  // Premultiplied-alpha safe multiply + screen tint (bit-identical to v0.2 when default)
  vec3 mulRgb = c.rgb * u_multiplyColor.rgb;
  vec3 scrRgb = mulRgb + u_screenColor.rgb * max(vec3(0.0), vec3(c.a) - mulRgb);
  vec4 tinted = vec4(scrRgb * u_multiplyColor.a, c.a * u_multiplyColor.a);
  float maskFactor = 1.0;
  if (u_useMask == 1) {
    float m = texture(u_mask, v_screenUv).a;
    maskFactor = u_invertMask == 1 ? (1.0 - m) : m;
  }
  outColor = tinted * (u_opacity * maskFactor);
}
`;

const DEFAULT_MULTIPLY: readonly [number, number, number, number] = [1, 1, 1, 1];
const DEFAULT_SCREEN: readonly [number, number, number, number] = [0, 0, 0, 0];

export interface RenderFrameStats {
  drawCalls: number;
  mainDrawCalls: number;
  maskPasses: number;
  textureBinds: number;
  batchedMeshes: number;
  atlasPages: number;
}

export interface WebGL2RendererOptions {
  useAtlas?: boolean;
  atlasMaxSize?: number;
  atlasPadding?: number;
  preserveDrawingBuffer?: boolean;
  mipmaps?: boolean;
  atlasMaxMipLevel?: number;
}

export interface UploadTexturesOptions {
  useAtlas?: boolean;
  maxSize?: number;
  padding?: number;
  mipmaps?: boolean;
  maxMipLevel?: number;
}

interface ExtTextureFilterAnisotropicLike {
  TEXTURE_MAX_ANISOTROPY_EXT: number;
  MAX_TEXTURE_MAX_ANISOTROPY_EXT: number;
}

function getSourceDimensions(source: TexImageSource): { width: number; height: number } {
  const s = source as unknown as {
    naturalWidth?: number;
    naturalHeight?: number;
    videoWidth?: number;
    videoHeight?: number;
    width?: number;
    height?: number;
  };
  return {
    width: Math.max(0, Math.floor(s.naturalWidth || s.videoWidth || s.width || 0)),
    height: Math.max(0, Math.floor(s.naturalHeight || s.videoHeight || s.height || 0)),
  };
}

function toDrawableCanvasSource(
  source: TexImageSource,
  width: number,
  height: number,
): { source: CanvasImageSource; tempCanvas: HTMLCanvasElement | null } {
  if (typeof ImageData !== "undefined" && source instanceof ImageData) {
    const tmp = document.createElement("canvas");
    tmp.width = width;
    tmp.height = height;
    const ctx = tmp.getContext("2d");
    if (ctx) ctx.putImageData(source, 0, 0);
    return { source: tmp, tempCanvas: tmp };
  }
  return { source: source as CanvasImageSource, tempCanvas: null };
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Failed to create WebGL shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "Unknown shader error";
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${log}`);
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error("Failed to create WebGL program");
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? "Unknown link error";
    gl.deleteProgram(prog);
    throw new Error(`Program link error: ${log}`);
  }
  return prog;
}

export interface RenderViewOptions {
  pan?: [number, number];
  zoom?: number;
  clearColor?: [number, number, number, number];
}

export class WebGL2RigRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private posBuf: WebGLBuffer;
  private uvBuf: WebGLBuffer;
  private idxBuf: WebGLBuffer;

  private textures = new Map<string, WebGLTexture>();
  private atlasTextures: WebGLTexture[] = [];
  private atlasLayout: AtlasPackResult | null = null;
  private defaultUseAtlas: boolean;
  private defaultAtlasMaxSize?: number;
  private defaultAtlasPadding?: number;
  private defaultMipmaps: boolean;
  private defaultAtlasMaxMipLevel: number;
  private anisoExt: ExtTextureFilterAnisotropicLike | null = null;
  private maxAnisotropy = 1;
  private posBufBytes = 0;
  private uvBufBytes = 0;
  private idxBufBytes = 0;
  private lastStats: RenderFrameStats = {
    drawCalls: 0,
    mainDrawCalls: 0,
    maskPasses: 0,
    textureBinds: 0,
    batchedMeshes: 0,
    atlasPages: 0,
  };
  private scratchPos = new Float32Array(0);
  private scratchUv = new Float32Array(0);
  private scratchIdx = new Uint16Array(0);

  private maskFbo: WebGLFramebuffer;
  private maskTex: WebGLTexture;
  private maskW = 0;
  private maskH = 0;

  private uResolution: WebGLUniformLocation;
  private uFrameSize: WebGLUniformLocation;
  private uPan: WebGLUniformLocation;
  private uZoom: WebGLUniformLocation;
  private uTex: WebGLUniformLocation;
  private uMask: WebGLUniformLocation;
  private uOpacity: WebGLUniformLocation;
  private uUseMask: WebGLUniformLocation;
  private uInvertMask: WebGLUniformLocation;
  private uMaskPass: WebGLUniformLocation;
  private uMultiplyColor: WebGLUniformLocation;
  private uScreenColor: WebGLUniformLocation;

  constructor(canvas: HTMLCanvasElement, options?: WebGL2RendererOptions) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: options?.preserveDrawingBuffer ?? false,
    });
    if (!gl) {
      throw new Error("WebGL2 context is unavailable on this canvas/browser");
    }
    this.gl = gl;
    this.defaultUseAtlas = options?.useAtlas ?? true;
    this.defaultAtlasMaxSize = options?.atlasMaxSize;
    this.defaultAtlasPadding = options?.atlasPadding;
    this.defaultMipmaps = options?.mipmaps ?? true;
    this.defaultAtlasMaxMipLevel = Math.max(0, Math.floor(options?.atlasMaxMipLevel ?? 3));
    if (typeof gl.getExtension === "function") {
      const ext = (gl.getExtension("EXT_texture_filter_anisotropic") ||
        gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic") ||
        gl.getExtension("MOZ_EXT_texture_filter_anisotropic")) as ExtTextureFilterAnisotropicLike | null;
      if (ext) {
        this.anisoExt = ext;
        const hwAniso = Number(gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
        this.maxAnisotropy = Number.isFinite(hwAniso)
          ? Math.min(4, Math.max(1, hwAniso))
          : 1;
      }
    }
    this.program = createProgram(gl, VERT_SRC, FRAG_MESH_SRC);

    const vao = gl.createVertexArray();
    const posBuf = gl.createBuffer();
    const uvBuf = gl.createBuffer();
    const idxBuf = gl.createBuffer();
    if (!vao || !posBuf || !uvBuf || !idxBuf) {
      throw new Error("Failed to allocate WebGL buffers");
    }
    this.vao = vao;
    this.posBuf = posBuf;
    this.uvBuf = uvBuf;
    this.idxBuf = idxBuf;

    gl.bindVertexArray(vao);
    const aPos = gl.getAttribLocation(this.program, "a_pos");
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const aUv = gl.getAttribLocation(this.program, "a_uv");
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bindVertexArray(null);

    this.uResolution = gl.getUniformLocation(this.program, "u_resolution")!;
    this.uFrameSize = gl.getUniformLocation(this.program, "u_frameSize")!;
    this.uPan = gl.getUniformLocation(this.program, "u_pan")!;
    this.uZoom = gl.getUniformLocation(this.program, "u_zoom")!;
    this.uTex = gl.getUniformLocation(this.program, "u_tex")!;
    this.uMask = gl.getUniformLocation(this.program, "u_mask")!;
    this.uOpacity = gl.getUniformLocation(this.program, "u_opacity")!;
    this.uUseMask = gl.getUniformLocation(this.program, "u_useMask")!;
    this.uInvertMask = gl.getUniformLocation(this.program, "u_invertMask")!;
    this.uMaskPass = gl.getUniformLocation(this.program, "u_maskPass")!;
    this.uMultiplyColor = gl.getUniformLocation(this.program, "u_multiplyColor")!;
    this.uScreenColor = gl.getUniformLocation(this.program, "u_screenColor")!;

    const fbo = gl.createFramebuffer();
    const tex = gl.createTexture();
    if (!fbo || !tex) throw new Error("Failed to create mask FBO");
    this.maskFbo = fbo;
    this.maskTex = tex;
    this.ensureMaskSize(Math.max(1, canvas.width), Math.max(1, canvas.height));
  }

  private ensureMaskSize(w: number, h: number): void {
    if (this.maskW === w && this.maskH === h) return;
    const gl = this.gl;
    this.maskW = w;
    this.maskH = h;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskFbo);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      this.maskTex,
      0,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private applyTextureSampling(useMipmaps: boolean, maxMipLevel?: number): void {
    const gl = this.gl;
    const canMip =
      useMipmaps &&
      (maxMipLevel === undefined || maxMipLevel > 0) &&
      typeof gl.generateMipmap === "function" &&
      typeof gl.LINEAR_MIPMAP_LINEAR === "number";
    if (canMip) {
      if (maxMipLevel !== undefined && typeof gl.TEXTURE_MAX_LEVEL === "number") {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, maxMipLevel);
      }
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (this.anisoExt && this.maxAnisotropy > 1 && typeof gl.texParameterf === "function") {
        gl.texParameterf(
          gl.TEXTURE_2D,
          this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT,
          this.maxAnisotropy,
        );
      }
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  uploadTexture(assetId: string, source: TexImageSource, mipmaps?: boolean): void {
    const gl = this.gl;
    if (this.atlasLayout && assetId in this.atlasLayout.placements) {
      delete this.atlasLayout.placements[assetId];
    }
    let tex = this.textures.get(assetId);
    if (!tex) {
      const created = gl.createTexture();
      if (!created) throw new Error("Failed to create texture");
      tex = created;
      this.textures.set(assetId, tex);
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.applyTextureSampling(mipmaps ?? this.defaultMipmaps);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  /**
   * Uploads multiple asset textures, optionally packing them into shared atlas pages
   * with edge extrusion (in browser environments) and clamped mipmaps to prevent bleed.
   */
  uploadTextures(
    sources: Record<string, TexImageSource> | Map<string, TexImageSource>,
    options?: UploadTexturesOptions,
  ): AtlasPackResult | null {
    this.clearTextures();
    const entries =
      sources instanceof Map ? Array.from(sources.entries()) : Object.entries(sources);
    if (entries.length === 0) return null;

    const useAtlas = options?.useAtlas ?? this.defaultUseAtlas;
    const useMipmaps = options?.mipmaps ?? this.defaultMipmaps;
    if (!useAtlas) {
      for (const [id, src] of entries) {
        this.uploadTexture(id, src, useMipmaps);
      }
      return null;
    }

    const gl = this.gl;
    const rawMaxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const hwMax = Number.isFinite(rawMaxTex) && rawMaxTex >= 16 ? rawMaxTex : 2048;
    const maxSize = Math.min(hwMax, options?.maxSize ?? this.defaultAtlasMaxSize ?? 2048);
    const padding = options?.padding ?? this.defaultAtlasPadding ?? (useMipmaps ? 8 : 2);
    const maxSafeLevel = padding >= 8 ? 3 : padding >= 4 ? 2 : padding >= 2 ? 1 : 0;
    const requestedMaxLevel = Math.max(
      0,
      Math.floor(options?.maxMipLevel ?? this.defaultAtlasMaxMipLevel),
    );
    const atlasMaxLevel = Math.min(requestedMaxLevel, maxSafeLevel);

    const sourceMap = new Map<string, TexImageSource>();
    const rects: Array<{ id: string; width: number; height: number }> = [];
    for (const [id, src] of entries) {
      sourceMap.set(id, src);
      const { width, height } = getSourceDimensions(src);
      if (width > 0 && height > 0) {
        rects.push({ id, width, height });
      } else {
        this.uploadTexture(id, src, useMipmaps);
      }
    }

    const layout = packTextureAtlas(rects, { maxSize, padding, powerOfTwo: true });
    this.atlasLayout = layout;

    for (const page of layout.pages) {
      const tex = gl.createTexture();
      if (!tex) throw new Error("Failed to create atlas texture");
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

      if (typeof document !== "undefined") {
        const pageCanvas = document.createElement("canvas");
        pageCanvas.width = page.width;
        pageCanvas.height = page.height;
        try {
          const ctx = pageCanvas.getContext("2d");
          if (!ctx) throw new Error("2D canvas context unavailable for texture atlas packing");
          ctx.clearRect(0, 0, page.width, page.height);
          ctx.imageSmoothingEnabled = false;
          const extrude = Math.min(padding, 8);

          for (const p of page.placements) {
            const src = sourceMap.get(p.id);
            if (!src) continue;
            const prepared = toDrawableCanvasSource(src, p.width, p.height);
            try {
              const drawSrc = prepared.source;
              ctx.drawImage(drawSrc, p.x, p.y, p.width, p.height);
              if (extrude >= 1) {
                // Edge and corner extrusion prevents bilinear and mipmap bleed inside shared atlas pages
                ctx.drawImage(drawSrc, 0, 0, p.width, 1, p.x, p.y - extrude, p.width, extrude);
                ctx.drawImage(
                  drawSrc,
                  0,
                  p.height - 1,
                  p.width,
                  1,
                  p.x,
                  p.y + p.height,
                  p.width,
                  extrude,
                );
                ctx.drawImage(drawSrc, 0, 0, 1, p.height, p.x - extrude, p.y, extrude, p.height);
                ctx.drawImage(
                  drawSrc,
                  p.width - 1,
                  0,
                  1,
                  p.height,
                  p.x + p.width,
                  p.y,
                  extrude,
                  p.height,
                );
                ctx.drawImage(drawSrc, 0, 0, 1, 1, p.x - extrude, p.y - extrude, extrude, extrude);
                ctx.drawImage(
                  drawSrc,
                  p.width - 1,
                  0,
                  1,
                  1,
                  p.x + p.width,
                  p.y - extrude,
                  extrude,
                  extrude,
                );
                ctx.drawImage(
                  drawSrc,
                  0,
                  p.height - 1,
                  1,
                  1,
                  p.x - extrude,
                  p.y + p.height,
                  extrude,
                  extrude,
                );
                ctx.drawImage(
                  drawSrc,
                  p.width - 1,
                  p.height - 1,
                  1,
                  1,
                  p.x + p.width,
                  p.y + p.height,
                  extrude,
                  extrude,
                );
              }
            } finally {
              if (prepared.tempCanvas) {
                prepared.tempCanvas.width = 0;
                prepared.tempCanvas.height = 0;
              }
            }
          }
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pageCanvas);
        } finally {
          pageCanvas.width = 0;
          pageCanvas.height = 0;
        }
      } else {
        // Headless / mock WebGL2 fallback without DOM canvas
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          page.width,
          page.height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          null,
        );
        for (const p of page.placements) {
          const src = sourceMap.get(p.id);
          if (!src) continue;
          gl.texSubImage2D(gl.TEXTURE_2D, 0, p.x, p.y, gl.RGBA, gl.UNSIGNED_BYTE, src);
        }
      }

      this.applyTextureSampling(useMipmaps, atlasMaxLevel);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      this.atlasTextures.push(tex);
    }

    for (const id of layout.oversized) {
      const src = sourceMap.get(id);
      if (src) this.uploadTexture(id, src, useMipmaps);
    }

    return layout;
  }

  getAtlasLayout(): AtlasPackResult | null {
    return this.atlasLayout;
  }

  getLastFrameStats(): RenderFrameStats {
    return { ...this.lastStats };
  }

  clearTextures(): void {
    const gl = this.gl;
    for (const tex of this.textures.values()) gl.deleteTexture(tex);
    this.textures.clear();
    for (const tex of this.atlasTextures) gl.deleteTexture(tex);
    this.atlasTextures = [];
    this.atlasLayout = null;
  }

  private resolveAssetBinding(
    assetId: string,
  ): { textureKey: string; texture: WebGLTexture; placement: AtlasPlacement | null } | null {
    const placement = this.atlasLayout?.placements[assetId];
    if (placement) {
      const atlasTex = this.atlasTextures[placement.page];
      if (atlasTex) {
        return {
          textureKey: `atlas:${placement.page}`,
          texture: atlasTex,
          placement,
        };
      }
    }
    const standalone = this.textures.get(assetId);
    if (!standalone) return null;
    return {
      textureKey: `tex:${assetId}`,
      texture: standalone,
      placement: null,
    };
  }

  private ensureScratchCapacity(vertFloats: number, indexCount: number): void {
    if (this.scratchPos.length < vertFloats) {
      const nextLen = Math.max(vertFloats, this.scratchPos.length * 2, 256);
      this.scratchPos = new Float32Array(nextLen);
    }
    if (this.scratchUv.length < vertFloats) {
      const nextLen = Math.max(vertFloats, this.scratchUv.length * 2, 256);
      this.scratchUv = new Float32Array(nextLen);
    }
    if (this.scratchIdx.length < indexCount) {
      const nextLen = Math.max(indexCount, this.scratchIdx.length * 2, 384);
      this.scratchIdx = new Uint16Array(nextLen);
    }
  }

  private setBlendMode(mode: EvaluatedMesh["blendMode"]): void {
    const gl = this.gl;
    switch (mode) {
      case "multiply":
        gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA);
        break;
      case "screen":
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
        break;
      case "add":
        gl.blendFunc(gl.ONE, gl.ONE);
        break;
      default:
        // Premultiplied alpha standard over
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        break;
    }
  }

  private uploadBuffer(
    target: number,
    buf: WebGLBuffer,
    data: ArrayBufferView,
    currentBytes: number,
  ): number {
    const gl = this.gl;
    gl.bindBuffer(target, buf);
    const needed = data.byteLength;
    if (typeof gl.bufferSubData !== "function") {
      gl.bufferData(target, data, gl.DYNAMIC_DRAW);
      return needed;
    }
    if (needed > currentBytes) {
      const allocBytes = Math.max(needed, currentBytes * 2, 1024);
      gl.bufferData(target, allocBytes, gl.DYNAMIC_DRAW);
      gl.bufferSubData(target, 0, data);
      return allocBytes;
    }
    gl.bufferSubData(target, 0, data);
    return currentBytes;
  }

  private drawGeometry(
    vertices: Float32Array,
    uvs: Float32Array,
    indices: Uint16Array,
    texture: WebGLTexture,
    opacity: number,
    multiplyColor: readonly [number, number, number, number],
    screenColor: readonly [number, number, number, number],
    maskPass: boolean,
    useMask: boolean,
    invertMask: boolean,
    state: {
      boundTex0: WebGLTexture | null;
      boundMaskTex: WebGLTexture | null | undefined;
      textureBinds: number;
    },
  ): void {
    const gl = this.gl;

    this.posBufBytes = this.uploadBuffer(gl.ARRAY_BUFFER, this.posBuf, vertices, this.posBufBytes);
    this.uvBufBytes = this.uploadBuffer(gl.ARRAY_BUFFER, this.uvBuf, uvs, this.uvBufBytes);
    this.idxBufBytes = this.uploadBuffer(
      gl.ELEMENT_ARRAY_BUFFER,
      this.idxBuf,
      indices,
      this.idxBufBytes,
    );

    if (state.boundTex0 !== texture) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      state.boundTex0 = texture;
      state.textureBinds++;
    }

    const wantMaskTex = useMask ? this.maskTex : null;
    if (state.boundMaskTex !== wantMaskTex) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, wantMaskTex);
      state.boundMaskTex = wantMaskTex;
    }

    gl.uniform1f(this.uOpacity, opacity);
    gl.uniform4f(
      this.uMultiplyColor,
      multiplyColor[0],
      multiplyColor[1],
      multiplyColor[2],
      multiplyColor[3],
    );
    gl.uniform4f(
      this.uScreenColor,
      screenColor[0],
      screenColor[1],
      screenColor[2],
      screenColor[3],
    );
    gl.uniform1i(this.uMaskPass, maskPass ? 1 : 0);
    gl.uniform1i(this.uUseMask, useMask ? 1 : 0);
    gl.uniform1i(this.uInvertMask, invertMask ? 1 : 0);

    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
  }

  render(frame: EvaluatedFrame, options?: RenderViewOptions): void {
    const gl = this.gl;
    const canvasW = Math.max(1, gl.canvas.width);
    const canvasH = Math.max(1, gl.canvas.height);
    this.ensureMaskSize(canvasW, canvasH);

    const pan = options?.pan ?? [0, 0];
    const zoom = options?.zoom ?? 1;
    const cc = options?.clearColor ?? [0, 0, 0, 0];

    // Map rig canvas size to WebGL viewport keeping aspect centered
    const fitScale = Math.min(canvasW / frame.width, canvasH / frame.height);
    const effZoom = zoom * fitScale;

    const meshById = new Map<string, EvaluatedMesh>();
    const visibleItems: RenderBatchItem[] = [];
    const visibleEntries: Array<{
      mesh: EvaluatedMesh;
      texture: WebGLTexture;
      placement: AtlasPlacement | null;
    }> = [];

    for (const m of frame.meshes) {
      meshById.set(m.nodeId, m);
      if (!m.visible || m.opacity <= 0.001) continue;
      const binding = this.resolveAssetBinding(m.assetId);
      if (!binding) continue;
      const maskTargetIds = m.clipTo?.targetIds ?? [];
      const maskKey = maskTargetIds.length > 0 ? maskTargetIds.join("\0") : "";
      visibleItems.push({
        id: m.nodeId,
        textureKey: binding.textureKey,
        blendMode: m.blendMode,
        maskKey,
        maskTargetIds,
        invertMask: Boolean(m.clipTo?.inverted),
        opacity: m.opacity,
        multiplyColor: m.multiplyColor ?? DEFAULT_MULTIPLY,
        screenColor: m.screenColor ?? DEFAULT_SCREEN,
        vertexCount: Math.floor(m.vertices.length / 2),
      });
      visibleEntries.push({
        mesh: m,
        texture: binding.texture,
        placement: binding.placement,
      });
    }

    const batches = planRenderBatches(visibleItems);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvasW, canvasH);
    gl.clearColor(cc[0], cc[1], cc[2], cc[3]);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    gl.uniform1i(this.uTex, 0);
    gl.uniform1i(this.uMask, 1);
    gl.uniform2f(this.uResolution, canvasW, canvasH);
    gl.uniform2f(this.uFrameSize, frame.width, frame.height);
    gl.uniform2f(this.uPan, pan[0], pan[1]);
    gl.uniform1f(this.uZoom, effZoom);

    const drawState = {
      boundTex0: null as WebGLTexture | null,
      boundMaskTex: undefined as WebGLTexture | null | undefined,
      textureBinds: 0,
    };
    let drawCalls = 0;
    let mainDrawCalls = 0;
    let maskPasses = 0;
    let lastMaskTargetKey: string | null = null;

    for (const batch of batches) {
      const hasMask = batch.maskKey.length > 0;
      if (hasMask && batch.maskKey !== lastMaskTargetKey) {
        // Unbind mask sampler before rendering into maskFbo to avoid WebGL2 feedback loops
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, null);
        drawState.boundMaskTex = null;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskFbo);
        gl.viewport(0, 0, this.maskW, this.maskH);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        for (const targetId of batch.maskTargetIds) {
          const target = meshById.get(targetId);
          if (!target || !target.visible || target.opacity <= 0.001) continue;
          const targetBinding = this.resolveAssetBinding(target.assetId);
          if (!targetBinding) continue;
          let targetUvs = target.uvs;
          if (targetBinding.placement) {
            this.ensureScratchCapacity(target.uvs.length, 0);
            targetUvs = remapUvsToAtlas(target.uvs, targetBinding.placement, this.scratchUv);
          }
          this.drawGeometry(
            target.vertices,
            targetUvs,
            target.indices,
            targetBinding.texture,
            target.opacity,
            target.multiplyColor ?? DEFAULT_MULTIPLY,
            DEFAULT_SCREEN,
            true,
            false,
            false,
            drawState,
          );
          drawCalls++;
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvasW, canvasH);
        lastMaskTargetKey = batch.maskKey;
        maskPasses++;
      }

      const firstEntry = visibleEntries[batch.itemIndices[0]];
      let batchVertices: Float32Array;
      let batchUvs: Float32Array;
      let batchIndices: Uint16Array;

      if (batch.itemIndices.length === 1) {
        batchVertices = firstEntry.mesh.vertices;
        batchIndices = firstEntry.mesh.indices;
        if (firstEntry.placement) {
          this.ensureScratchCapacity(firstEntry.mesh.uvs.length, 0);
          batchUvs = remapUvsToAtlas(firstEntry.mesh.uvs, firstEntry.placement, this.scratchUv);
        } else {
          batchUvs = firstEntry.mesh.uvs;
        }
      } else {
        let totalVertFloats = 0;
        let totalIndices = 0;
        for (const idx of batch.itemIndices) {
          const m = visibleEntries[idx].mesh;
          totalVertFloats += m.vertices.length;
          totalIndices += m.indices.length;
        }
        this.ensureScratchCapacity(totalVertFloats, totalIndices);

        let vertFloatOffset = 0;
        let indexOffset = 0;
        let vertexBase = 0;
        for (const idx of batch.itemIndices) {
          const entry = visibleEntries[idx];
          const m = entry.mesh;
          this.scratchPos.set(m.vertices, vertFloatOffset);
          if (entry.placement) {
            const uvDst = this.scratchUv.subarray(vertFloatOffset, vertFloatOffset + m.uvs.length);
            remapUvsToAtlas(m.uvs, entry.placement, uvDst);
          } else {
            this.scratchUv.set(m.uvs, vertFloatOffset);
          }
          for (let k = 0; k < m.indices.length; k++) {
            this.scratchIdx[indexOffset + k] = m.indices[k] + vertexBase;
          }
          vertFloatOffset += m.vertices.length;
          indexOffset += m.indices.length;
          vertexBase += Math.floor(m.vertices.length / 2);
        }
        batchVertices = this.scratchPos.subarray(0, vertFloatOffset);
        batchUvs = this.scratchUv.subarray(0, vertFloatOffset);
        batchIndices = this.scratchIdx.subarray(0, indexOffset);
      }

      this.setBlendMode(batch.blendMode);
      this.drawGeometry(
        batchVertices,
        batchUvs,
        batchIndices,
        firstEntry.texture,
        batch.opacity,
        batch.multiplyColor,
        batch.screenColor,
        false,
        hasMask,
        batch.invertMask,
        drawState,
      );
      mainDrawCalls++;
      drawCalls++;
    }

    gl.bindVertexArray(null);
    this.lastStats = {
      drawCalls,
      mainDrawCalls,
      maskPasses,
      textureBinds: drawState.textureBinds,
      batchedMeshes: visibleEntries.length,
      atlasPages: this.atlasTextures.length,
    };
  }

  dispose(): void {
    const gl = this.gl;
    this.clearTextures();
    gl.deleteTexture(this.maskTex);
    gl.deleteFramebuffer(this.maskFbo);
    gl.deleteBuffer(this.posBuf);
    gl.deleteBuffer(this.uvBuf);
    gl.deleteBuffer(this.idxBuf);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
    this.posBufBytes = 0;
    this.uvBufBytes = 0;
    this.idxBufBytes = 0;
  }
}
