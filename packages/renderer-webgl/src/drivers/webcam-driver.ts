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

export interface WebcamFaceDriverOptions extends WebcamMappingOptions, MediaPipeLoaderOptions {
  id?: string;
  priority?: number;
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
  private readonly customCreateLandmarker?: () => Promise<FaceLandmarkerInstance>;
  private readonly customGetUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  private readonly customCreateVideo?: () => HTMLVideoElement;
  private readonly nowFn: () => number;

  private status: DriverStatus = "idle";
  private error: string | null = null;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private landmarker: FaceLandmarkerInstance | null = null;
  private lastVideoTime = -1;
  private lastTimestampMs = 0;
  private lastParams: Record<string, number> = {};

  constructor(options?: WebcamFaceDriverOptions) {
    this.id = options?.id ?? "webcam";
    this.priority = options?.priority ?? 30;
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

  async connect(): Promise<void> {
    if (this.status === "active") return;
    this.status = "connecting";
    this.error = null;

    try {
      const getUserMedia =
        this.customGetUserMedia ??
        (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia
          ? (c: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(c)
          : null);
      if (!getUserMedia) {
        throw new Error("Camera API (navigator.mediaDevices.getUserMedia) is unavailable");
      }

      const stream = await getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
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

      const landmarker = this.customCreateLandmarker
        ? await this.customCreateLandmarker()
        : await (async () => {
            const { createMediaPipeFaceLandmarker } = await import("./mediapipe-loader.js");
            return await createMediaPipeFaceLandmarker(this.loaderOptions);
          })();
      this.landmarker = landmarker;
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
    if (this.status !== "active" || !this.landmarker || !this.video) {
      return {};
    }
    if (this.video.readyState !== undefined && this.video.readyState < 2) {
      return { ...this.lastParams };
    }
    const videoTime = this.video.currentTime;
    if (videoTime === this.lastVideoTime) {
      return { ...this.lastParams };
    }
    this.lastVideoTime = videoTime;

    const now = this.nowFn();
    const ts = now > this.lastTimestampMs ? now : this.lastTimestampMs + 1;
    this.lastTimestampMs = ts;

    const result = this.landmarker.detectForVideo(this.video, ts);
    const mapped = mapFaceLandmarkerResultToParams(result, this.mappingOptions);
    if (Object.keys(mapped).length > 0) {
      this.lastParams = mapped;
    }
    return { ...this.lastParams };
  }

  private releaseResources(): void {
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
  }

  dispose(): void {
    this.releaseResources();
    this.status = "idle";
  }
}
