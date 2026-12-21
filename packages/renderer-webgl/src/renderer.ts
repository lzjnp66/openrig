import { EvaluatedFrame, EvaluatedMesh } from "@openrig/core";

const VERT_SRC = `#version 300 es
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

const FRAG_MESH_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_screenUv;
uniform sampler2D u_tex;
uniform sampler2D u_mask;
uniform float u_opacity;
uniform int u_useMask;
uniform int u_invertMask;
uniform int u_maskPass;
out vec4 outColor;

void main() {
  vec4 c = texture(u_tex, v_uv);
  // Texture is uploaded with UNPACK_PREMULTIPLY_ALPHA_WEBGL = true
  if (u_maskPass == 1) {
    float a = c.a * u_opacity;
    outColor = vec4(a, a, a, a);
    return;
  }
  float maskFactor = 1.0;
  if (u_useMask == 1) {
    float m = texture(u_mask, v_screenUv).a;
    maskFactor = u_invertMask == 1 ? (1.0 - m) : m;
  }
  outColor = c * (u_opacity * maskFactor);
}
`;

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

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      throw new Error("WebGL2 context is unavailable on this canvas/browser");
    }
    this.gl = gl;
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

  uploadTexture(assetId: string, source: TexImageSource): void {
    const gl = this.gl;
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
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  clearTextures(): void {
    const gl = this.gl;
    for (const tex of this.textures.values()) gl.deleteTexture(tex);
    this.textures.clear();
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

  private drawMesh(mesh: EvaluatedMesh, opacity: number, maskPass: boolean, useMask: boolean, invertMask: boolean): void {
    const gl = this.gl;
    const tex = this.textures.get(mesh.assetId);
    if (!tex) return;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.DYNAMIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.uvs, gl.DYNAMIC_DRAW);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.DYNAMIC_DRAW);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.uTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, useMask ? this.maskTex : null);
    gl.uniform1i(this.uMask, 1);

    gl.uniform1f(this.uOpacity, opacity);
    gl.uniform1i(this.uMaskPass, maskPass ? 1 : 0);
    gl.uniform1i(this.uUseMask, useMask ? 1 : 0);
    gl.uniform1i(this.uInvertMask, invertMask ? 1 : 0);

    gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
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
    const resX = canvasW;
    const resY = canvasH;
    const panX = pan[0];
    const panY = pan[1];

    const meshById = new Map<string, EvaluatedMesh>();
    for (const m of frame.meshes) meshById.set(m.nodeId, m);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvasW, canvasH);
    gl.clearColor(cc[0], cc[1], cc[2], cc[3]);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    gl.uniform2f(this.uResolution, resX, resY);
    gl.uniform2f(this.uFrameSize, frame.width, frame.height);
    gl.uniform2f(this.uPan, panX, panY);
    gl.uniform1f(this.uZoom, effZoom);

    for (const mesh of frame.meshes) {
      if (!mesh.visible || mesh.opacity <= 0.001) continue;

      const hasMask = Boolean(mesh.clipTo && mesh.clipTo.targetIds.length > 0);
      if (hasMask && mesh.clipTo) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskFbo);
        gl.viewport(0, 0, this.maskW, this.maskH);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        for (const targetId of mesh.clipTo.targetIds) {
          const target = meshById.get(targetId);
          if (!target || !target.visible || target.opacity <= 0.001) continue;
          this.drawMesh(target, target.opacity, true, false, false);
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvasW, canvasH);
      }

      this.setBlendMode(mesh.blendMode);
      this.drawMesh(
        mesh,
        mesh.opacity,
        false,
        hasMask,
        Boolean(mesh.clipTo?.inverted),
      );
    }

    gl.bindVertexArray(null);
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
  }
}
