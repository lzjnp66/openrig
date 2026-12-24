import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  computeLipSyncFromAudio,
  DriverBlender,
  DriverStatus,
  mapFaceLandmarkerResultToParams,
  MicLipSyncDriver,
  MouseGazeDriver,
  ParameterDriver,
  PresetBlendDriver,
  WebcamFaceDriver,
} from "../src/drivers/index.js";

const REPO_ROOT = resolve(__dirname, "../../..");

function collectJsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(full));
    } else if (entry.name.endsWith(".js")) {
      results.push(full);
    }
  }
  return results;
}

function makeMockDriver(
  id: string,
  priority: number,
  sampleFn: () => Record<string, number>,
  status: DriverStatus = "active",
): ParameterDriver {
  let curStatus: DriverStatus = status;
  return {
    id,
    kind: "custom",
    priority,
    getStatus: () => curStatus,
    getError: () => null,
    connect: async () => {
      curStatus = "active";
    },
    sample: sampleFn,
    dispose: () => {
      curStatus = "idle";
    },
  };
}

function makeRotationMatrixY(deg: number): number[] {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  // Column-major 4x4 Ry(deg)
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
}

function makeRotationMatrixX(deg: number): number[] {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  // Column-major 4x4 Rx(deg)
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
}

function makeRotationMatrixZ(deg: number): number[] {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  // Column-major 4x4 Rz(deg)
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

describe("@openrig/renderer-webgl live drivers", () => {
  it("fuses drivers by priority, clamps/ignores invalid values, smooths, decays, and respects manual overrides", () => {
    const blender = new DriverBlender([], { smoothingHz: 12, settleEpsilon: 1e-3 });
    blender.addDriver(
      makeMockDriver("low", 10, () => ({
        ParamAngleX: 10,
        ParamAngleY: 999,
        ParamBreath: Number.NaN,
      })),
    );
    blender.addDriver(
      makeMockDriver("high", 30, () => ({
        ParamAngleX: 25,
        ParamMouthOpenY: 0.8,
      })),
    );
    blender.addDriver(
      makeMockDriver("inactive", 50, () => ({ ParamAngleX: -30 }), "idle"),
    );

    const step1 = blender.step(1 / 60);
    // Higher priority wins ParamAngleX (toward 25), ParamAngleY clamped to 30, NaN ignored
    expect(step1.ParamAngleX).toBeGreaterThan(0);
    expect(step1.ParamAngleX).toBeLessThan(25);
    expect(step1.ParamAngleY).toBeGreaterThan(0);
    expect(step1.ParamAngleY).toBeLessThanOrEqual(30);
    expect(step1.ParamBreath).toBeUndefined();
    expect(step1.ParamMouthOpenY).toBeGreaterThan(0);

    let last = step1;
    for (let i = 0; i < 60; i++) {
      const next = blender.step(1 / 60);
      expect(next.ParamAngleX).toBeGreaterThanOrEqual(last.ParamAngleX - 1e-6);
      last = next;
    }
    expect(last.ParamAngleX).toBeCloseTo(25, 2);
    expect(last.ParamAngleY).toBeCloseTo(30, 2);
    expect(last.ParamMouthOpenY).toBeCloseTo(0.8, 2);

    // Manual override applies immediately without smoothing lag
    const manual = blender.step(1 / 60, { ParamAngleX: -12, ParamMouthOpenY: 5 });
    expect(manual.ParamAngleX).toBe(-12);
    expect(manual.ParamMouthOpenY).toBe(1);

    // Remove drivers -> values decay back to defaults and stop emitting once settled
    blender.removeDriver("low");
    blender.removeDriver("high");
    let decayed = blender.step(0.05);
    expect(decayed.ParamAngleX).toBeDefined();
    expect(Math.abs(decayed.ParamAngleX)).toBeLessThan(12);
    for (let i = 0; i < 40; i++) {
      decayed = blender.step(0.05);
    }
    expect(decayed).toEqual({});
  });

  it("computes lip-sync mouthOpenY and mouthForm from audio buffers", () => {
    const silence = new Float32Array(128);
    expect(computeLipSyncFromAudio(silence)).toEqual({ mouthOpenY: 0, mouthForm: 0 });

    const quiet = new Float32Array(128).fill(0.005);
    expect(computeLipSyncFromAudio(quiet)).toEqual({ mouthOpenY: 0, mouthForm: 0 });

    const loud = new Float32Array(128).fill(0.2);
    const lowFreq = new Uint8Array(16);
    lowFreq[1] = 255;
    const highFreq = new Uint8Array(16);
    highFreq[14] = 255;

    const lowRes = computeLipSyncFromAudio(loud, lowFreq);
    const highRes = computeLipSyncFromAudio(loud, highFreq);
    expect(lowRes.mouthOpenY).toBeGreaterThan(0.5);
    expect(lowRes.mouthOpenY).toBeLessThanOrEqual(1);
    expect(highRes.mouthForm).toBeGreaterThan(lowRes.mouthForm);

    const clipped = new Float32Array(128).fill(2.5);
    expect(computeLipSyncFromAudio(clipped).mouthOpenY).toBe(1);
  });

  it("maps MediaPipe FaceLandmarker matrices and blendshapes accurately", () => {
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const neutral = mapFaceLandmarkerResultToParams({
      facialTransformationMatrixes: [{ data: identity }],
      faceBlendshapes: [
        {
          categories: [
            { categoryName: "eyeBlinkLeft", score: 0 },
            { categoryName: "eyeBlinkRight", score: 0 },
            { categoryName: "jawOpen", score: 0 },
          ],
        },
      ],
    });
    expect(neutral.ParamAngleX).toBeCloseTo(0, 5);
    expect(neutral.ParamAngleY).toBeCloseTo(0, 5);
    expect(neutral.ParamAngleZ).toBeCloseTo(0, 5);
    expect(neutral.ParamEyeLOpen).toBeCloseTo(1, 5);
    expect(neutral.ParamEyeROpen).toBeCloseTo(1, 5);
    expect(neutral.ParamMouthOpenY).toBeCloseTo(0, 5);

    const yawUnmirrored = mapFaceLandmarkerResultToParams(
      { facialTransformationMatrixes: [{ data: makeRotationMatrixY(20) }] },
      { mirror: false },
    );
    expect(yawUnmirrored.ParamAngleX).toBeCloseTo(20, 2);
    expect(yawUnmirrored.ParamAngleY).toBeCloseTo(0, 2);
    expect(yawUnmirrored.ParamAngleZ).toBeCloseTo(0, 2);

    const yawMirrored = mapFaceLandmarkerResultToParams(
      { facialTransformationMatrixes: [{ data: makeRotationMatrixY(20) }] },
      { mirror: true },
    );
    expect(yawMirrored.ParamAngleX).toBeCloseTo(-20, 2);

    const pitch = mapFaceLandmarkerResultToParams(
      { facialTransformationMatrixes: [{ data: makeRotationMatrixX(15) }] },
      { mirror: false },
    );
    expect(pitch.ParamAngleY).toBeCloseTo(15, 2);

    const roll = mapFaceLandmarkerResultToParams(
      { facialTransformationMatrixes: [{ data: makeRotationMatrixZ(10) }] },
      { mirror: false },
    );
    expect(roll.ParamAngleZ).toBeCloseTo(10, 2);

    const expr = mapFaceLandmarkerResultToParams(
      {
        faceBlendshapes: [
          {
            categories: [
              { categoryName: "eyeBlinkLeft", score: 0.9 },
              { categoryName: "eyeBlinkRight", score: 0.0 },
              { categoryName: "jawOpen", score: 0.6 },
              { categoryName: "mouthSmileLeft", score: 0.8 },
              { categoryName: "mouthSmileRight", score: 0.8 },
              { categoryName: "mouthFrownLeft", score: 0.0 },
              { categoryName: "eyeLookOutLeft", score: 0.6 },
              { categoryName: "eyeLookInRight", score: 0.6 },
            ],
          },
        ],
      },
      { mirror: true },
    );
    // Mirrored swaps viewer left blink -> avatar right eye closed
    expect(expr.ParamEyeLOpen).toBeCloseTo(1, 2);
    expect(expr.ParamEyeROpen).toBeCloseTo(0, 2);
    expect(expr.ParamMouthOpenY).toBeGreaterThan(0.6);
    expect(expr.ParamMouthForm).toBeGreaterThan(0.5);
    expect(expr.ParamEyeBallX).toBeLessThan(-0.4);
  });

  it("handles WebcamFaceDriver, MicLipSyncDriver, MouseGazeDriver, and PresetBlendDriver lifecycle & fallback", async () => {
    const camStop = vi.fn();
    const landmarkerClose = vi.fn();
    const videoPause = vi.fn();
    const fakeVideo = {
      srcObject: null as MediaStream | null,
      readyState: 4,
      currentTime: 0,
      play: vi.fn(async () => {}),
      pause: videoPause,
    } as unknown as HTMLVideoElement;

    let detectCalls = 0;
    const webcam = new WebcamFaceDriver({
      getUserMedia: async () =>
        ({
          getTracks: () => [{ stop: camStop }],
        }) as unknown as MediaStream,
      createVideoElement: () => fakeVideo,
      createLandmarker: async () => ({
        detectForVideo: () => {
          detectCalls++;
          return {
            faceBlendshapes: [
              { categories: [{ categoryName: "jawOpen", score: 0.5 }] },
            ],
          };
        },
        close: landmarkerClose,
      }),
      now: () => 100 + detectCalls * 16,
    });

    await webcam.connect();
    expect(webcam.getStatus()).toBe("active");
    fakeVideo.currentTime = 1;
    const wSample1 = webcam.sample();
    expect(wSample1.ParamMouthOpenY).toBeCloseTo(0.6, 2);
    // Duplicate currentTime reuses cache without calling detectForVideo again
    const wSampleDup = webcam.sample();
    expect(wSampleDup.ParamMouthOpenY).toBeCloseTo(0.6, 2);
    expect(detectCalls).toBe(1);
    webcam.dispose();
    expect(webcam.getStatus()).toBe("idle");
    expect(camStop).toHaveBeenCalledTimes(1);
    expect(landmarkerClose).toHaveBeenCalledTimes(1);
    expect(videoPause).toHaveBeenCalledTimes(1);

    const micStop = vi.fn();
    const sourceDisconnect = vi.fn();
    const audioClose = vi.fn(async () => {});
    const mic = new MicLipSyncDriver({
      getUserMedia: async () =>
        ({
          getTracks: () => [{ stop: micStop }],
        }) as unknown as MediaStream,
      createAudioContext: () => ({
        state: "running",
        close: audioClose,
        createMediaStreamSource: () => ({
          connect: () => {},
          disconnect: sourceDisconnect,
        }),
        createAnalyser: () => ({
          fftSize: 64,
          frequencyBinCount: 32,
          smoothingTimeConstant: 0.5,
          getFloatTimeDomainData: (arr) => {
            arr.fill(0.18);
          },
          getByteFrequencyData: (arr) => {
            arr.fill(0);
            arr[20] = 200;
          },
        }),
      }),
    });
    await mic.connect();
    expect(mic.getStatus()).toBe("active");
    const mSample = mic.sample();
    expect(mSample.ParamMouthOpenY).toBeGreaterThan(0.5);
    mic.dispose();
    expect(mic.getStatus()).toBe("idle");
    expect(micStop).toHaveBeenCalledTimes(1);
    expect(sourceDisconnect).toHaveBeenCalledTimes(1);
    expect(audioClose).toHaveBeenCalledTimes(1);

    // Graceful fallback in Node when browser media APIs are unavailable
    const bareWebcam = new WebcamFaceDriver();
    await expect(bareWebcam.connect()).rejects.toThrow();
    expect(bareWebcam.getStatus()).toBe("error");
    const bareMic = new MicLipSyncDriver();
    await expect(bareMic.connect()).rejects.toThrow();
    expect(bareMic.getStatus()).toBe("error");

    const blender = new DriverBlender();
    const mouse = new MouseGazeDriver({ attachWindowListener: false });
    await mouse.connect();
    mouse.setNormalizedTarget(0.5, -0.5);
    const preset = new PresetBlendDriver();
    preset.setPreset({ ParamBreath: 0.7 });
    blender.addDriver(mouse);
    blender.addDriver(bareWebcam);
    blender.addDriver(bareMic);
    blender.addDriver(preset);

    const fused = blender.step(0.1);
    expect(fused.ParamAngleX).toBeGreaterThan(0);
    expect(fused.ParamBreath).toBeGreaterThan(0);
    mouse.dispose();
    preset.dispose();
  });

  it("keeps @openrig/core and @openrig/modifiers zero-DOM/zero-ML and lazily splits MediaPipe in editor dist", () => {
    const forbidden = [
      "navigator.mediaDevices",
      "AudioContext",
      "FaceLandmarker",
      "tasks-vision",
      "@mediapipe",
      "document.createElement",
    ];

    for (const pkg of ["core", "modifiers"]) {
      const distDir = resolve(REPO_ROOT, "packages", pkg, "dist");
      const files = collectJsFiles(distDir);
      expect(files.length, `expected built files in ${distDir}`).toBeGreaterThan(0);
      for (const file of files) {
        const text = readFileSync(file, "utf-8");
        for (const token of forbidden) {
          expect(text, `${file} must not contain "${token}"`).not.toContain(token);
        }
      }
    }

    const editorAssetsDir = resolve(REPO_ROOT, "packages", "editor", "dist", "assets");
    expect(existsSync(editorAssetsDir), "run build before tests").toBe(true);
    const assetFiles = readdirSync(editorAssetsDir);
    const lazyChunk = assetFiles.find((name) => /^mediapipe-loader-.*\.js$/.test(name));
    expect(lazyChunk, `expected mediapipe-loader-*.js chunk in ${assetFiles.join(", ")}`).toBeDefined();

    const mainChunk = assetFiles.find((name) => /^index-.*\.js$/.test(name));
    expect(mainChunk).toBeDefined();
    const mainSrc = readFileSync(join(editorAssetsDir, mainChunk!), "utf-8");
    expect(mainSrc).not.toContain("@mediapipe/tasks-vision");
    expect(mainSrc).not.toContain("FilesetResolver");
  });
});
