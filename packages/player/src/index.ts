export {
  createEmbeddedPlayer,
  type EmbeddedPlayerInstance,
  type EmbeddedRigBootData,
  type LiveLoopHandle,
} from "@openrig/renderer-webgl/player-core";
export {
  WebGL2RigRenderer,
  type RenderFrameStats,
  type RenderViewOptions,
  type UploadTexturesOptions,
  type WebGL2RendererOptions,
} from "@openrig/renderer-webgl/renderer";
export {
  applyPremultipliedTint,
  packTextureAtlas,
  planRenderBatches,
  remapUvsToAtlas,
  type AtlasPackOptions,
  type AtlasPackResult,
  type AtlasPageLayout,
  type AtlasPlacement,
  type AtlasRectInput,
  type PlannedRenderBatch,
  type RenderBatchItem,
} from "@openrig/renderer-webgl/atlas";
export {
  canvasToMeshLocal,
  canvasToWarpLocal,
  createAutoGluePairs,
  defaultMeshGenerator,
  evaluateCurve,
  evaluateKeyforms,
  getMeshVertexCount,
  PhysicsEngine,
  RigRuntime,
  type DebugWarpOverlay,
  type EvaluatedFrame,
  type EvaluatedMesh,
  type MeshData,
  type ModifierCompiler,
} from "@openrig/core";
export {
  bakeModifier,
  getBuiltinModifierPlugins,
  getModifierPlugin,
} from "@openrig/modifiers";
export {
  DEFAULT_MULTIPLY_COLOR,
  DEFAULT_SCREEN_COLOR,
  migrateProject,
  SCHEMA_VERSION,
  validateProject,
  type AssetDef,
  type BlendMode,
  type Color4,
  type CubicBezierCurve,
  type GlueConstraint,
  type KeyformBinding,
  type KeyformCurve,
  type KeyformCurvePreset,
  type KeyformProperty,
  type KeyformValue,
  type MeshNode,
  type OpenRigProject,
  type ParameterDef,
  type PhysicsRigDef,
  type RotationDeformerNode,
  type SceneNode,
  type SemanticRole,
  type SmartModifier,
  type Vec2,
  type WarpDeformerNode,
} from "@openrig/spec";

import type { EvaluatedFrame } from "@openrig/core";
import type { ParameterDriver } from "@openrig/renderer-webgl/drivers";
import {
  createEmbeddedPlayer,
  type LiveLoopHandle,
} from "@openrig/renderer-webgl/player-core";
import type { RenderFrameStats } from "@openrig/renderer-webgl/renderer";
import { migrateProject, type OpenRigProject } from "@openrig/spec";

export interface MountOpenRigPlayerOptions {
  project?: OpenRigProject;
  assetUrls?: Record<string, string>;
  rigUrl?: string;
  assetBaseUrl?: string;
  fetchImpl?: typeof fetch;
  autoStart?: boolean;
  transparent?: boolean;
  useAtlas?: boolean;
  tracking?: boolean;
  initialPose?: string | Record<string, number>;
  onStatus?: (text: string) => void;
}

export interface MountedOpenRigPlayer {
  project: OpenRigProject;
  setPreset(name: string | null): void;
  setPose(overrides: Record<string, number> | null): void;
  setTracking(on: boolean): void;
  setWebcamTracking(on: boolean): Promise<boolean>;
  setMicLipSync(on: boolean): Promise<boolean>;
  addDriver(driver: ParameterDriver): void;
  removeDriver(driverId: string): void;
  renderPose(
    overrides: Record<string, number>,
    warmupFrames?: number,
    clearColor?: [number, number, number, number],
  ): EvaluatedFrame;
  getStats(): RenderFrameStats | null;
  dispose(): void;
}

/**
 * Resolves relative `project.assets[*].path` entries against `baseUrl`.
 */
export function resolveRigAssetUrls(
  project: Pick<OpenRigProject, "assets">,
  baseUrl: string,
): Record<string, string> {
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const out: Record<string, string> = {};
  for (const [assetId, def] of Object.entries(project.assets)) {
    if (/^(data:|https?:|blob:|\/)/i.test(def.path)) {
      out[assetId] = def.path;
    } else {
      const cleanRel = def.path.replace(/^\.?\//, "");
      out[assetId] = `${normalizedBase}${cleanRel}`;
    }
  }
  return out;
}

function inferDirUrl(rigUrl: string): string {
  const clean = rigUrl.split(/[?#]/)[0];
  const idx = clean.lastIndexOf("/");
  if (idx < 0) return "./";
  return clean.slice(0, idx + 1);
}

export async function mountOpenRigPlayer(
  canvas: HTMLCanvasElement,
  options: MountOpenRigPlayerOptions,
): Promise<MountedOpenRigPlayer> {
  let project: OpenRigProject;
  let assetUrls: Record<string, string>;

  if (options.project) {
    project = migrateProject(options.project);
    assetUrls =
      options.assetUrls ??
      resolveRigAssetUrls(project, options.assetBaseUrl ?? "./");
  } else if (options.rigUrl) {
    const fetchFn = options.fetchImpl ?? globalThis.fetch;
    if (typeof fetchFn !== "function") {
      throw new Error("fetch is unavailable; provide options.fetchImpl or options.project");
    }
    const resp = await fetchFn(options.rigUrl);
    if (!resp.ok) {
      throw new Error(`Failed to fetch rig.json (${resp.status}): ${options.rigUrl}`);
    }
    project = migrateProject(await resp.json());
    assetUrls =
      options.assetUrls ??
      resolveRigAssetUrls(project, options.assetBaseUrl ?? inferDirUrl(options.rigUrl));
  } else {
    throw new Error("mountOpenRigPlayer requires either options.project or options.rigUrl");
  }

  const embedded = await createEmbeddedPlayer(canvas, {
    project,
    assetUrls,
    transparent: options.transparent,
    useAtlas: options.useAtlas,
  });

  let loop: LiveLoopHandle | null = null;
  if (options.autoStart !== false) {
    loop = embedded.startLiveLoop({
      transparent: options.transparent,
      onStatus: options.onStatus,
    });
    if (options.tracking === false) {
      loop.setTracking(false);
    }
  }

  const resolvePose = (pose?: string | Record<string, number> | null) => {
    if (!pose) return null;
    if (typeof pose === "string") {
      return project.presets[pose] ?? null;
    }
    return pose;
  };

  if (options.initialPose) {
    const overrides = resolvePose(options.initialPose);
    if (overrides) {
      if (loop) loop.setPose(overrides);
      else embedded.renderPose(overrides, 0, options.transparent ? [0, 0, 0, 0] : [0.08, 0.09, 0.11, 1]);
    }
  }

  return {
    project,
    setPreset(name) {
      const overrides = name ? (project.presets[name] ?? null) : null;
      loop?.setPose(overrides);
    },
    setPose(overrides) {
      loop?.setPose(overrides);
    },
    setTracking(on) {
      loop?.setTracking(on);
    },
    async setWebcamTracking(on) {
      return loop ? await loop.setWebcamTracking(on) : false;
    },
    async setMicLipSync(on) {
      return loop ? await loop.setMicLipSync(on) : false;
    },
    addDriver(driver) {
      loop?.addDriver(driver);
    },
    removeDriver(driverId) {
      loop?.removeDriver(driverId);
    },
    renderPose(overrides, warmupFrames, clearColor) {
      return embedded.renderPose(overrides, warmupFrames, clearColor);
    },
    getStats() {
      return embedded.renderer.getLastFrameStats();
    },
    dispose() {
      if (loop) {
        loop.dispose();
        loop = null;
      } else {
        embedded.renderer.dispose();
      }
    },
  };
}
