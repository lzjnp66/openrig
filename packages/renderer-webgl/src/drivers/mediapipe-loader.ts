export interface FaceBlendshapeCategory {
  categoryName: string;
  score: number;
}

export interface FaceLandmarkerLikeResult {
  faceBlendshapes?: Array<{ categories: FaceBlendshapeCategory[] }>;
  facialTransformationMatrixes?: Array<{ data: ArrayLike<number> }>;
}

export interface FaceLandmarkerInstance {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): FaceLandmarkerLikeResult;
  close?: () => void;
}

export interface MediaPipeLoaderOptions {
  visionModuleUrl?: string;
  wasmRoot?: string;
  modelAssetPath?: string;
  delegate?: "GPU" | "CPU";
}

export const DEFAULT_VISION_MODULE_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
export const DEFAULT_WASM_ROOT =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
export const DEFAULT_FACE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

const FALLBACK_VISION_MODULE_URL =
  "https://fastly.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
const FALLBACK_WASM_ROOT =
  "https://fastly.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";

interface VisionModuleShape {
  FilesetResolver?: {
    forVisionTasks(root: string): Promise<unknown>;
  };
  FaceLandmarker?: {
    createFromOptions(
      vision: unknown,
      options: Record<string, unknown>,
    ): Promise<FaceLandmarkerInstance>;
  };
}

interface MediaPipeAssetSet {
  visionModuleUrl: string;
  wasmRoot: string;
  modelAssetPath: string;
  label: string;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function resolveLocalMediaPipeAssets(): Promise<MediaPipeAssetSet | null> {
  if (
    typeof window === "undefined" ||
    typeof location === "undefined" ||
    typeof fetch !== "function"
  ) {
    return null;
  }
  if (location.protocol !== "http:" && location.protocol !== "https:") {
    return null;
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 1500) : null;
  try {
    const res = await fetch("/mediapipe/face_landmarker.task", {
      method: "HEAD",
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const origin = location.origin;
    return {
      visionModuleUrl: new URL("/mediapipe/vision_bundle.mjs", origin).href,
      wasmRoot: new URL("/mediapipe/wasm", origin).href,
      modelAssetPath: new URL("/mediapipe/face_landmarker.task", origin).href,
      label: "local",
    };
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function loadFromAssetSet(
  assets: MediaPipeAssetSet,
  preferredDelegate: "GPU" | "CPU",
): Promise<FaceLandmarkerInstance> {
  const mod = (await withTimeout(
    import(/* @vite-ignore */ assets.visionModuleUrl) as Promise<VisionModuleShape>,
    15000,
    "MediaPipe 面捕模块加载超时",
  )) as VisionModuleShape;
  if (!mod.FilesetResolver || !mod.FaceLandmarker) {
    throw new Error("Loaded MediaPipe vision module is missing FilesetResolver or FaceLandmarker");
  }

  const vision = await withTimeout(
    mod.FilesetResolver.forVisionTasks(assets.wasmRoot),
    15000,
    "MediaPipe 面捕 WASM 加载超时",
  );
  const createWith = (delegate: "GPU" | "CPU") =>
    withTimeout(
      mod.FaceLandmarker!.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: assets.modelAssetPath,
          delegate,
        },
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
        runningMode: "VIDEO",
        numFaces: 1,
      }),
      15000,
      "MediaPipe 面捕模型加载超时",
    );

  if (preferredDelegate === "GPU") {
    try {
      return await createWith("GPU");
    } catch {
      return await createWith("CPU");
    }
  }
  return await createWith("CPU");
}

export async function createMediaPipeFaceLandmarker(
  options?: MediaPipeLoaderOptions,
): Promise<FaceLandmarkerInstance> {
  const preferredDelegate = options?.delegate ?? "GPU";
  const hasExplicitUrls =
    Boolean(options?.visionModuleUrl) ||
    Boolean(options?.wasmRoot) ||
    Boolean(options?.modelAssetPath);

  const candidates: MediaPipeAssetSet[] = [];
  if (hasExplicitUrls) {
    candidates.push({
      visionModuleUrl: options?.visionModuleUrl ?? DEFAULT_VISION_MODULE_URL,
      wasmRoot: options?.wasmRoot ?? DEFAULT_WASM_ROOT,
      modelAssetPath: options?.modelAssetPath ?? DEFAULT_FACE_MODEL_URL,
      label: "custom",
    });
  } else {
    const localAssets = await resolveLocalMediaPipeAssets();
    if (localAssets) {
      candidates.push(localAssets);
    }
    candidates.push({
      visionModuleUrl: DEFAULT_VISION_MODULE_URL,
      wasmRoot: DEFAULT_WASM_ROOT,
      modelAssetPath: DEFAULT_FACE_MODEL_URL,
      label: "jsdelivr",
    });
    candidates.push({
      visionModuleUrl: FALLBACK_VISION_MODULE_URL,
      wasmRoot: FALLBACK_WASM_ROOT,
      modelAssetPath: DEFAULT_FACE_MODEL_URL,
      label: "fastly",
    });
  }

  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      return await loadFromAssetSet(candidate, preferredDelegate);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(String(lastError ?? "MediaPipe 面捕模型加载失败"));
}
