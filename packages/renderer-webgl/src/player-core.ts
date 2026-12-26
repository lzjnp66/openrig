import { EvaluatedFrame, RigRuntime } from "@openrig/core";
import { getBuiltinModifierPlugins } from "@openrig/modifiers";
import { OpenRigProject } from "@openrig/spec";
import {
  DriverBlender,
  MicLipSyncDriver,
  MouseGazeDriver,
  ParameterDriver,
  PresetBlendDriver,
  WebcamFaceDriver,
} from "./drivers/index.js";
import { WebGL2RigRenderer } from "./renderer.js";

export interface EmbeddedRigBootData {
  project: OpenRigProject;
  /** Asset ID -> data URL or relative URL */
  assetUrls: Record<string, string>;
  transparent?: boolean;
  useAtlas?: boolean;
  preserveDrawingBuffer?: boolean;
  mipmaps?: boolean;
}

export interface LiveLoopHandle {
  setTracking(on: boolean): void;
  setPose(overrides: Record<string, number> | null): void;
  setWebcamTracking(on: boolean): Promise<boolean>;
  setMicLipSync(on: boolean): Promise<boolean>;
  addDriver(driver: ParameterDriver): void;
  removeDriver(driverId: string): void;
  dispose(): void;
}

export interface EmbeddedPlayerInstance {
  runtime: RigRuntime;
  renderer: WebGL2RigRenderer;
  renderPose(
    overrides: Record<string, number>,
    warmupFrames?: number,
    clearColor?: [number, number, number, number],
  ): EvaluatedFrame;
  startLiveLoop(options?: {
    transparent?: boolean;
    onStatus?: (text: string) => void;
  }): LiveLoopHandle;
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

export async function createEmbeddedPlayer(
  canvas: HTMLCanvasElement,
  data: EmbeddedRigBootData,
): Promise<EmbeddedPlayerInstance> {
  const renderer = new WebGL2RigRenderer(canvas, {
    useAtlas: data.useAtlas,
    preserveDrawingBuffer: data.preserveDrawingBuffer,
    mipmaps: data.mipmaps,
  });
  const plugins = getBuiltinModifierPlugins();
  const runtime = new RigRuntime(data.project, plugins);

  const loadedImages: Record<string, HTMLImageElement> = {};
  await Promise.all(
    Object.entries(data.assetUrls).map(async ([assetId, url]) => {
      loadedImages[assetId] = await loadImage(url);
    }),
  );
  renderer.uploadTextures(loadedImages, {
    useAtlas: data.useAtlas ?? true,
    mipmaps: data.mipmaps,
  });
  for (const key of Object.keys(loadedImages)) {
    const img = loadedImages[key];
    img.onload = null;
    img.onerror = null;
    delete loadedImages[key];
  }

  return {
    runtime,
    renderer,
    renderPose(
      overrides: Record<string, number>,
      warmupFrames = 0,
      clearColor: [number, number, number, number] = [0.09, 0.1, 0.12, 1],
    ) {
      runtime.resetPhysics();
      let frame = runtime.step(0, overrides, false);
      for (let i = 0; i < warmupFrames; i++) {
        frame = runtime.step(1 / 60, overrides, false);
      }
      renderer.render(frame, { clearColor });
      return frame;
    },
    startLiveLoop(options?: { transparent?: boolean; onStatus?: (text: string) => void }): LiveLoopHandle {
      const transparent = options?.transparent ?? false;
      const blender = new DriverBlender(data.project.parameters, { smoothingHz: 14 });
      const mouseDriver = new MouseGazeDriver({ priority: 10, attachWindowListener: true });
      const presetDriver = new PresetBlendDriver({ priority: 50 });
      const webcamDriver = new WebcamFaceDriver({ priority: 30 });
      const micDriver = new MicLipSyncDriver({ priority: 40 });
      const customDrivers = new Map<string, ParameterDriver>();

      let tracking = true;
      let disposed = false;
      let rafId = 0;
      let lastTs = performance.now();

      blender.addDriver(mouseDriver);
      blender.addDriver(presetDriver);
      void mouseDriver.connect();

      const tick = (now: number) => {
        if (disposed) return;
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
        lastTs = now;
        const stepOverrides = blender.step(dt);
        const frame = runtime.step(dt, stepOverrides, true);
        renderer.render(frame, {
          clearColor: transparent ? [0, 0, 0, 0] : [0.08, 0.09, 0.11, 1],
        });
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);

      return {
        setTracking(on: boolean) {
          tracking = on;
          if (on) {
            void mouseDriver.connect();
          } else {
            mouseDriver.dispose();
          }
          options?.onStatus?.(on ? "视线跟随已开启" : "视线跟随已暂停");
        },
        setPose(overrides: Record<string, number> | null) {
          presetDriver.setPreset(overrides);
        },
        async setWebcamTracking(on: boolean): Promise<boolean> {
          if (!on) {
            webcamDriver.dispose();
            blender.removeDriver(webcamDriver.id);
            options?.onStatus?.("摄像头面捕已关闭");
            return true;
          }
          options?.onStatus?.("正在启用摄像头面捕…");
          try {
            await webcamDriver.connect();
            if (disposed) {
              webcamDriver.dispose();
              return false;
            }
            blender.addDriver(webcamDriver);
            options?.onStatus?.("摄像头面捕已开启");
            return true;
          } catch {
            webcamDriver.dispose();
            blender.removeDriver(webcamDriver.id);
            if (tracking && mouseDriver.getStatus() !== "active") {
              void mouseDriver.connect();
            }
            options?.onStatus?.("摄像头面捕启用失败，已回退至视线跟随");
            return false;
          }
        },
        async setMicLipSync(on: boolean): Promise<boolean> {
          if (!on) {
            micDriver.dispose();
            blender.removeDriver(micDriver.id);
            options?.onStatus?.("麦克风口型已关闭");
            return true;
          }
          options?.onStatus?.("正在启用麦克风口型…");
          try {
            await micDriver.connect();
            if (disposed) {
              micDriver.dispose();
              return false;
            }
            blender.addDriver(micDriver);
            options?.onStatus?.("麦克风口型已开启");
            return true;
          } catch {
            micDriver.dispose();
            blender.removeDriver(micDriver.id);
            options?.onStatus?.("麦克风口型启用失败");
            return false;
          }
        },
        addDriver(driver: ParameterDriver) {
          customDrivers.set(driver.id, driver);
          blender.addDriver(driver);
        },
        removeDriver(driverId: string) {
          const existing = customDrivers.get(driverId);
          if (existing) {
            existing.dispose();
            customDrivers.delete(driverId);
          }
          blender.removeDriver(driverId);
        },
        dispose() {
          disposed = true;
          cancelAnimationFrame(rafId);
          mouseDriver.dispose();
          webcamDriver.dispose();
          micDriver.dispose();
          presetDriver.dispose();
          for (const d of customDrivers.values()) {
            d.dispose();
          }
          customDrivers.clear();
          renderer.dispose();
        },
      };
    },
  };
}
