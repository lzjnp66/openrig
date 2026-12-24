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

export async function createMediaPipeFaceLandmarker(
  options?: MediaPipeLoaderOptions,
): Promise<FaceLandmarkerInstance> {
  const moduleUrl = options?.visionModuleUrl ?? DEFAULT_VISION_MODULE_URL;
  const wasmRoot = options?.wasmRoot ?? DEFAULT_WASM_ROOT;
  const modelAssetPath = options?.modelAssetPath ?? DEFAULT_FACE_MODEL_URL;
  const preferredDelegate = options?.delegate ?? "GPU";

  const mod = (await import(/* @vite-ignore */ moduleUrl)) as VisionModuleShape;
  if (!mod.FilesetResolver || !mod.FaceLandmarker) {
    throw new Error("Loaded MediaPipe vision module is missing FilesetResolver or FaceLandmarker");
  }

  const vision = await mod.FilesetResolver.forVisionTasks(wasmRoot);
  const createWith = (delegate: "GPU" | "CPU") =>
    mod.FaceLandmarker!.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath,
        delegate,
      },
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      runningMode: "VIDEO",
      numFaces: 1,
    });

  if (preferredDelegate === "GPU") {
    try {
      return await createWith("GPU");
    } catch {
      return await createWith("CPU");
    }
  }
  return await createWith("CPU");
}
