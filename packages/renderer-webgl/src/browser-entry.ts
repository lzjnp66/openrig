import { RigRuntime } from "@openrig/core";
import { getBuiltinModifierPlugins } from "@openrig/modifiers";
import { OpenRigProject } from "@openrig/spec";
import { WebGL2RigRenderer } from "./renderer.js";

export interface EmbeddedRigBootData {
  project: OpenRigProject;
  /** Asset ID -> data URL or relative URL */
  assetUrls: Record<string, string>;
  transparent?: boolean;
}

export interface LiveLoopHandle {
  setTracking(on: boolean): void;
  setPose(overrides: Record<string, number> | null): void;
  dispose(): void;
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
) {
  const renderer = new WebGL2RigRenderer(canvas);
  const plugins = getBuiltinModifierPlugins();
  const runtime = new RigRuntime(data.project, plugins);

  await Promise.all(
    Object.entries(data.assetUrls).map(async ([assetId, url]) => {
      const img = await loadImage(url);
      renderer.uploadTexture(assetId, img);
    }),
  );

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
      let targetX = 0;
      let targetY = 0;
      let curX = 0;
      let curY = 0;
      let tracking = true;
      let activeOverrides: Record<string, number> | null = null;
      let rafId = 0;
      let lastTs = performance.now();

      const onMove = (e: PointerEvent) => {
        if (!tracking) return;
        const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
        targetX = Math.max(-30, Math.min(30, nx * 30));
        targetY = Math.max(-30, Math.min(30, ny * 30));
      };
      window.addEventListener("pointermove", onMove);

      const tick = (now: number) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
        lastTs = now;
        curX += (targetX - curX) * Math.min(1, dt * 8);
        curY += (targetY - curY) * Math.min(1, dt * 8);
        const stepOverrides: Record<string, number> = {
          ParamAngleX: curX,
          ParamAngleY: curY,
          ...(activeOverrides ?? {}),
        };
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
          if (!on) {
            targetX = 0;
            targetY = 0;
          }
          options?.onStatus?.(on ? "视线跟随已开启" : "视线跟随已暂停");
        },
        setPose(overrides: Record<string, number> | null) {
          activeOverrides = overrides ? { ...overrides } : null;
        },
        dispose() {
          cancelAnimationFrame(rafId);
          window.removeEventListener("pointermove", onMove);
          renderer.dispose();
        },
      };
    },
  };
}

// Expose globally when bundled as IIFE for headless snapshots and standalone HTML player
(globalThis as Record<string, unknown>).OpenRigPlayer = {
  createEmbeddedPlayer,
  WebGL2RigRenderer,
};
