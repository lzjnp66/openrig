import type {
  FaceLandmarkerInstance,
  FaceLandmarkerLikeResult,
  MediaPipeLoaderOptions,
} from "./mediapipe-loader.js";
import { DriverStatus, ParameterDriver } from "./types.js";

export interface WebcamMappingOptions {
  mirror?: boolean;
  yawGain?: number;
  pitchGain?: number;
  rollGain?: number;
  blinkGain?: number;
  mouthOpenGain?: number;
  smileGain?: number;
}

export type WebcamTrackingMode = "mediapipe" | "basic";

export interface WebcamFaceDriverOptions extends WebcamMappingOptions, MediaPipeLoaderOptions {
  id?: string;
  priority?: number;
  allowBasicFallback?: boolean;
  createLandmarker?: () => Promise<FaceLandmarkerInstance>;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createVideoElement?: () => HTMLVideoElement;
  now?: () => number;
}

function clamp(v: number, min: number, max: number): number {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

const RAD_TO_DEG = 180 / Math.PI;

/**
 * Lightweight zero-dependency canvas centroid tracker used when MediaPipe model
 * assets cannot be reached. Tracks warm skin-tone / bright face centroid shift
 * relative to the initial calibration frames.
 */
class BasicCameraFaceTracker {
  private readonly width = 64;
  private readonly height = 48;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private baseFrames = 0;
  private baseSumX = 0;
  private baseSumY = 0;
  private baseX = 0.5;
  private baseY = 0.5;
  private smoothX = 0;
  private smoothY = 0;

  constructor() {
    if (typeof document === "undefined") {
      throw new Error("DOM document unavailable for basic camera tracking");
    }
    const canvas = document.createElement("canvas");
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("2D canvas context unavailable for basic camera tracking");
    }
    this.canvas = canvas;
    this.ctx = ctx;
  }

  track(video: HTMLVideoElement, mirror: boolean): Record<string, number> {
    if (!this.ctx) return {};
    const w = this.width;
    const h = this.height;
    try {
      this.ctx.drawImage(video, 0, 0, w, h);
    } catch {
      return {};
    }
    const data = this.ctx.getImageData(0, 0, w, h).data;

    const xMin = Math.floor(w * 0.16);
    const xMax = Math.ceil(w * 0.84);
    const yMin = Math.floor(h * 0.1);
    const yMax = Math.ceil(h * 0.9);

    let sumX = 0;
    let sumY = 0;
    let totalW = 0;

    let brightSumX = 0;
    let brightSumY = 0;
    let brightTotalW = 0;

    for (let y = yMin; y < yMax; y++) {
      for (let x = xMin; x < xMax; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        if (luma > 60 && luma < 248) {
          const bw = luma / 255;
          brightSumX += x * bw;
          brightSumY += y * bw;
          brightTotalW += bw;
        }
        if (r > 95 && g > 40 && b > 20 && r - b > 15 && r > g && r < 252) {
          const sw = 0.5 + (r - b) / 255;
          sumX += x * sw;
          sumY += y * sw;
          totalW += sw;
        }
      }
    }

    const useSkin = totalW >= 24;
    const denom = useSkin ? totalW : brightTotalW;
    if (denom <= 1e-3) return {};

    const cx = (useSkin ? sumX : brightSumX) / denom / w;
    const cy = (useSkin ? sumY : brightSumY) / denom / h;

    if (this.baseFrames < 8) {
      this.baseSumX += cx;
      this.baseSumY += cy;
      this.baseFrames++;
      this.baseX = this.baseSumX / this.baseFrames;
      this.baseY = this.baseSumY / this.baseFrames;
    }

    const sign = mirror ? -1 : 1;
    const dx = (cx - this.baseX) * sign;
    const dy = this.baseY - cy;

    this.smoothX = this.smoothX * 0.72 + dx * 0.28;
    this.smoothY = this.smoothY * 0.72 + dy * 0.28;

    return {
      ParamAngleX: clamp(this.smoothX * 150, -26, 26),
      ParamAngleY: clamp(this.smoothY * 120, -20, 20),
      ParamEyeBallX: clamp(this.smoothX * 5.0, -0.9, 0.9),
      ParamEyeBallY: clamp(this.smoothY * 4.2, -0.75, 0.75),
    };
  }

  dispose(): void {
    this.ctx = null;
    this.canvas = null;
    this.baseFrames = 0;
    this.baseSumX = 0;
    this.baseSumY = 0;
    this.smoothX = 0;
    this.smoothY = 0;
  }
}

function waitForVideoMetadata(video: HTMLVideoElement, timeoutMs = 1200): Promise<void> {
  if ((video.readyState ?? 0) >= 1 || typeof video.addEventListener !== "function") {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener?.("loadedmetadata", done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    video.addEventListener("loadedmetadata", done);
  });
}

/**
 * Maps a MediaPipe FaceLandmarker frame result into normalized OpenRig parameters.
 * Rotation matrix convention: column-major 4x4 with R = Ry(yaw) * Rx(pitch) * Rz(roll).
 */
export function mapFaceLandmarkerResultToParams(
  result: FaceLandmarkerLikeResult,
  options?: WebcamMappingOptions,
): Record<string, number> {
  const categories = result.faceBlendshapes?.[0]?.categories;
  const mat = result.facialTransformationMatrixes?.[0]?.data;
  if ((!categories || categories.length === 0) && (!mat || mat.length < 11)) {
    return {};
  }

  const mirror = options?.mirror ?? true;
  const sign = mirror ? -1 : 1;
  const yawGain = options?.yawGain ?? 1;
  const pitchGain = options?.pitchGain ?? 1;
  const rollGain = options?.rollGain ?? 1;
  const blinkGain = options?.blinkGain ?? 1.15;
  const mouthOpenGain = options?.mouthOpenGain ?? 1.2;
  const smileGain = options?.smileGain ?? 1.25;

  const output: Record<string, number> = {};

  if (mat && mat.length >= 11) {
    const r10 = mat[1];
    const r11 = mat[5];
    const r02 = mat[8];
    const r12 = mat[9];
    const r22 = mat[10];

    const pitchRad = Math.asin(clamp(-r12, -1, 1));
    const yawRad = Math.atan2(r02, r22);
    const rollRad = Math.atan2(r10, r11);

    output.ParamAngleX = clamp(yawRad * RAD_TO_DEG * yawGain * sign, -30, 30);
    output.ParamAngleY = clamp(pitchRad * RAD_TO_DEG * pitchGain, -30, 30);
    output.ParamAngleZ = clamp(rollRad * RAD_TO_DEG * rollGain * sign, -30, 30);
  }

  if (categories && categories.length > 0) {
    const scores: Record<string, number> = {};
    for (const c of categories) {
      if (Number.isFinite(c.score)) scores[c.categoryName] = c.score;
    }

    const rawLeftOpen = clamp(1 - (scores.eyeBlinkLeft ?? 0) * blinkGain, 0, 1);
    const rawRightOpen = clamp(1 - (scores.eyeBlinkRight ?? 0) * blinkGain, 0, 1);
    output.ParamEyeLOpen = mirror ? rawRightOpen : rawLeftOpen;
    output.ParamEyeROpen = mirror ? rawLeftOpen : rawRightOpen;

    const lookX =
      (((scores.eyeLookOutLeft ?? 0) - (scores.eyeLookInLeft ?? 0)) +
        ((scores.eyeLookInRight ?? 0) - (scores.eyeLookOutRight ?? 0))) *
      0.5 *
      sign;
    const lookY =
      (((scores.eyeLookUpLeft ?? 0) - (scores.eyeLookDownLeft ?? 0)) +
        ((scores.eyeLookUpRight ?? 0) - (scores.eyeLookDownRight ?? 0))) *
      0.5;
    output.ParamEyeBallX = clamp(lookX, -1, 1);
    output.ParamEyeBallY = clamp(lookY, -1, 1);

    output.ParamMouthOpenY = clamp((scores.jawOpen ?? 0) * mouthOpenGain, 0, 1);
    const smile = ((scores.mouthSmileLeft ?? 0) + (scores.mouthSmileRight ?? 0)) * 0.5;
    const frown = ((scores.mouthFrownLeft ?? 0) + (scores.mouthFrownRight ?? 0)) * 0.5;
    output.ParamMouthForm = clamp((smile - frown) * smileGain, -1, 1);
  }

  return output;
}

export class WebcamFaceDriver implements ParameterDriver {
  readonly id: string;
  readonly kind = "webcam" as const;
  readonly priority: number;

  private readonly mappingOptions: WebcamMappingOptions;
  private readonly loaderOptions: MediaPipeLoaderOptions;
  private readonly allowBasicFallback: boolean;
  private readonly customCreateLandmarker?: () => Promise<FaceLandmarkerInstance>;
  private readonly customGetUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  private readonly customCreateVideo?: () => HTMLVideoElement;
  private readonly nowFn: () => number;

  private status: DriverStatus = "idle";
  private error: string | null = null;
  private trackingMode: WebcamTrackingMode | null = null;
  private fallbackReason: string | null = null;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private landmarker: FaceLandmarkerInstance | null = null;
  private basicTracker: BasicCameraFaceTracker | null = null;
  private lastVideoTime = -1;
  private lastTimestampMs = 0;
  private lastParams: Record<string, number> = {};

  constructor(options?: WebcamFaceDriverOptions) {
    this.id = options?.id ?? "webcam";
    this.priority = options?.priority ?? 30;
    this.allowBasicFallback = options?.allowBasicFallback ?? true;
    this.mappingOptions = {
      mirror: options?.mirror,
      yawGain: options?.yawGain,
      pitchGain: options?.pitchGain,
      rollGain: options?.rollGain,
      blinkGain: options?.blinkGain,
      mouthOpenGain: options?.mouthOpenGain,
      smileGain: options?.smileGain,
    };
    this.loaderOptions = {
      visionModuleUrl: options?.visionModuleUrl,
      wasmRoot: options?.wasmRoot,
      modelAssetPath: options?.modelAssetPath,
      delegate: options?.delegate,
    };
    this.customCreateLandmarker = options?.createLandmarker;
    this.customGetUserMedia = options?.getUserMedia;
    this.customCreateVideo = options?.createVideoElement;
    this.nowFn = options?.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  }

  getStatus(): DriverStatus {
    return this.status;
  }

  getError(): string | null {
    return this.error;
  }

  getStream(): MediaStream | null {
    return this.stream;
  }

  getTrackingMode(): WebcamTrackingMode | null {
    return this.trackingMode;
  }

  getFallbackReason(): string | null {
    return this.fallbackReason;
  }

  async connect(): Promise<void> {
    if (this.status === "active") return;
    this.status = "connecting";
    this.error = null;
    this.trackingMode = null;
    this.fallbackReason = null;

    try {
      const getUserMedia =
        this.customGetUserMedia ??
        (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia
          ? (c: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(c)
          : null);
      if (!getUserMedia) {
        throw new Error("Camera API (navigator.mediaDevices.getUserMedia) is unavailable");
      }

      let stream: MediaStream;
      try {
        stream = await getUserMedia({
          video: {
            facingMode: "user",
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });
      } catch (mediaErr) {
        const errName = (mediaErr as { name?: string } | null)?.name ?? "";
        if (errName === "OverconstrainedError" || errName === "NotFoundError") {
          stream = await getUserMedia({ video: true, audio: false });
        } else {
          throw mediaErr;
        }
      }
      this.stream = stream;

      const video = this.customCreateVideo
        ? this.customCreateVideo()
        : (() => {
            if (typeof document === "undefined") {
              throw new Error("DOM document is unavailable for video element creation");
            }
            const el = document.createElement("video");
            el.muted = true;
            el.playsInline = true;
            return el;
          })();
      video.srcObject = stream;
      this.video = video;
      if (typeof video.play === "function") {
        await video.play();
      }
      await waitForVideoMetadata(video, 1200);

      if (this.customCreateLandmarker) {
        this.landmarker = await this.customCreateLandmarker();
        this.trackingMode = "mediapipe";
      } else {
        try {
          const { createMediaPipeFaceLandmarker } = await import("./mediapipe-loader.js");
          this.landmarker = await createMediaPipeFaceLandmarker(this.loaderOptions);
          this.trackingMode = "mediapipe";
        } catch (mpErr) {
          const mpMsg = mpErr instanceof Error ? mpErr.message : String(mpErr);
          if (this.allowBasicFallback && typeof document !== "undefined") {
            try {
              this.basicTracker = new BasicCameraFaceTracker();
              this.trackingMode = "basic";
              this.fallbackReason = mpMsg;
            } catch {
              throw mpErr;
            }
          } else {
            throw mpErr;
          }
        }
      }

      this.lastVideoTime = -1;
      this.lastTimestampMs = 0;
      this.lastParams = {};
      this.status = "active";
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.releaseResources();
      this.error = message;
      this.status = "error";
      throw err instanceof Error ? err : new Error(message);
    }
  }

  sample(): Record<string, number> {
    if (this.status !== "active" || !this.video) {
      return {};
    }
    if (!this.landmarker && !this.basicTracker) {
      return {};
    }
    if (this.video.readyState !== undefined && this.video.readyState < 2) {
      return { ...this.lastParams };
    }
    if (
      (this.video.videoWidth !== undefined && this.video.videoWidth === 0) ||
      (this.video.videoHeight !== undefined && this.video.videoHeight === 0)
    ) {
      return { ...this.lastParams };
    }
    const videoTime = this.video.currentTime;
    if (videoTime === this.lastVideoTime) {
      return { ...this.lastParams };
    }
    this.lastVideoTime = videoTime;

    if (this.landmarker) {
      const now = this.nowFn();
      const ts = now > this.lastTimestampMs ? now : this.lastTimestampMs + 1;
      this.lastTimestampMs = ts;

      try {
        const result = this.landmarker.detectForVideo(this.video, ts);
        const mapped = mapFaceLandmarkerResultToParams(result, this.mappingOptions);
        if (Object.keys(mapped).length > 0) {
          this.lastParams = mapped;
        }
      } catch {
        // Keep last valid params if a single frame fails detection
      }
      return { ...this.lastParams };
    }

    if (this.basicTracker) {
      const mirror = this.mappingOptions.mirror ?? true;
      const mapped = this.basicTracker.track(this.video, mirror);
      if (Object.keys(mapped).length > 0) {
        this.lastParams = mapped;
      }
      return { ...this.lastParams };
    }

    return { ...this.lastParams };
  }

  private releaseResources(): void {
    if (this.basicTracker) {
      try {
        this.basicTracker.dispose();
      } catch {
        // ignore
      }
      this.basicTracker = null;
    }
    if (this.landmarker) {
      try {
        this.landmarker.close?.();
      } catch {
        // ignore
      }
      this.landmarker = null;
    }
    if (this.video) {
      try {
        this.video.pause?.();
        this.video.srcObject = null;
      } catch {
        // ignore
      }
      this.video = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }
    this.lastParams = {};
    this.lastVideoTime = -1;
    this.trackingMode = null;
    this.fallbackReason = null;
  }

  dispose(): void {
    this.releaseResources();
    this.status = "idle";
  }
}
