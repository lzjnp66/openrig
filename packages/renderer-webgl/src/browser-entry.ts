import { packTextureAtlas, remapUvsToAtlas } from "./atlas.js";
import {
  DriverBlender,
  MicLipSyncDriver,
  MouseGazeDriver,
  PresetBlendDriver,
  WebcamFaceDriver,
} from "./drivers/index.js";
import {
  createEmbeddedPlayer,
  EmbeddedPlayerInstance,
  EmbeddedRigBootData,
  LiveLoopHandle,
} from "./player-core.js";
import { WebGL2RigRenderer } from "./renderer.js";

export { createEmbeddedPlayer };
export type { EmbeddedPlayerInstance, EmbeddedRigBootData, LiveLoopHandle };

// Expose globally when bundled as IIFE for headless snapshots and standalone HTML player
(globalThis as Record<string, unknown>).OpenRigPlayer = {
  createEmbeddedPlayer,
  WebGL2RigRenderer,
  packTextureAtlas,
  remapUvsToAtlas,
  DriverBlender,
  MouseGazeDriver,
  MicLipSyncDriver,
  WebcamFaceDriver,
  PresetBlendDriver,
};
