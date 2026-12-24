import { DriverStatus, ParameterDriver } from "./types.js";

export interface MicAnalysisOptions {
  noiseFloor?: number;
  gain?: number;
  formGain?: number;
}

export interface AudioAnalyserLike {
  fftSize: number;
  frequencyBinCount: number;
  smoothingTimeConstant: number;
  getFloatTimeDomainData(array: Float32Array<ArrayBuffer>): void;
  getByteFrequencyData(array: Uint8Array<ArrayBuffer>): void;
}

export interface MediaStreamSourceLike {
  connect(destination: AudioAnalyserLike): void;
  disconnect(): void;
}

export interface AudioContextLike {
  state?: string;
  resume?: () => Promise<void>;
  close?: () => Promise<void>;
  createMediaStreamSource(stream: MediaStream): MediaStreamSourceLike;
  createAnalyser(): AudioAnalyserLike;
}

export interface MicLipSyncDriverOptions extends MicAnalysisOptions {
  id?: string;
  priority?: number;
  fftSize?: number;
  smoothingTimeConstant?: number;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createAudioContext?: () => AudioContextLike;
}

export function computeLipSyncFromAudio(
  timeDomain: ArrayLike<number>,
  frequencyBins?: ArrayLike<number>,
  options?: MicAnalysisOptions,
): { mouthOpenY: number; mouthForm: number } {
  const len = timeDomain.length;
  if (len === 0) return { mouthOpenY: 0, mouthForm: 0 };

  const noiseFloor = options?.noiseFloor ?? 0.015;
  const gain = options?.gain ?? 4.5;
  const formGain = options?.formGain ?? 1.8;

  let sumSq = 0;
  for (let i = 0; i < len; i++) {
    const v = timeDomain[i];
    if (Number.isFinite(v)) sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / len);
  if (rms <= noiseFloor) return { mouthOpenY: 0, mouthForm: 0 };

  const mouthOpenY = Math.min(1, Math.max(0, (rms - noiseFloor) * gain));

  let mouthForm = 0;
  if (frequencyBins && frequencyBins.length > 1) {
    let weightedSum = 0;
    let totalEnergy = 0;
    for (let i = 0; i < frequencyBins.length; i++) {
      const mag = frequencyBins[i];
      if (!Number.isFinite(mag) || mag <= 0) continue;
      weightedSum += i * mag;
      totalEnergy += mag;
    }
    if (totalEnergy > 0) {
      const centroid = weightedSum / (totalEnergy * (frequencyBins.length - 1));
      const rawForm = (centroid - 0.35) * formGain * Math.min(1, mouthOpenY * 1.4);
      mouthForm = Math.min(0.8, Math.max(-0.6, rawForm));
    }
  }

  return { mouthOpenY, mouthForm };
}

export class MicLipSyncDriver implements ParameterDriver {
  readonly id: string;
  readonly kind = "mic" as const;
  readonly priority: number;

  private readonly fftSize: number;
  private readonly smoothingTimeConstant: number;
  private readonly analysisOptions: MicAnalysisOptions;
  private readonly customGetUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  private readonly customCreateAudioContext?: () => AudioContextLike;

  private status: DriverStatus = "idle";
  private error: string | null = null;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContextLike | null = null;
  private source: MediaStreamSourceLike | null = null;
  private analyser: AudioAnalyserLike | null = null;
  private timeBuf: Float32Array<ArrayBuffer> | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;

  constructor(options?: MicLipSyncDriverOptions) {
    this.id = options?.id ?? "mic";
    this.priority = options?.priority ?? 40;
    this.fftSize = options?.fftSize ?? 512;
    this.smoothingTimeConstant = options?.smoothingTimeConstant ?? 0.5;
    this.analysisOptions = {
      noiseFloor: options?.noiseFloor,
      gain: options?.gain,
      formGain: options?.formGain,
    };
    this.customGetUserMedia = options?.getUserMedia;
    this.customCreateAudioContext = options?.createAudioContext;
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
        throw new Error("Microphone API (navigator.mediaDevices.getUserMedia) is unavailable");
      }

      const stream = await getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      this.stream = stream;

      const createAudioCtx =
        this.customCreateAudioContext ??
        (() => {
          const g = globalThis as unknown as {
            AudioContext?: new () => AudioContextLike;
            webkitAudioContext?: new () => AudioContextLike;
          };
          const Ctor = g.AudioContext ?? g.webkitAudioContext;
          if (!Ctor) throw new Error("Web Audio API (AudioContext) is unavailable");
          return new Ctor();
        });

      const audioCtx = createAudioCtx();
      this.audioCtx = audioCtx;
      if (audioCtx.state === "suspended" && typeof audioCtx.resume === "function") {
        await audioCtx.resume();
      }

      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = this.fftSize;
      analyser.smoothingTimeConstant = this.smoothingTimeConstant;
      source.connect(analyser);

      this.source = source;
      this.analyser = analyser;
      this.timeBuf = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      this.freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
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
    if (this.status !== "active" || !this.analyser || !this.timeBuf || !this.freqBuf) {
      return {};
    }
    this.analyser.getFloatTimeDomainData(this.timeBuf);
    this.analyser.getByteFrequencyData(this.freqBuf);
    const { mouthOpenY, mouthForm } = computeLipSyncFromAudio(
      this.timeBuf,
      this.freqBuf,
      this.analysisOptions,
    );
    return {
      ParamMouthOpenY: mouthOpenY,
      ParamMouthForm: mouthForm,
    };
  }

  private releaseResources(): void {
    if (this.source) {
      try {
        this.source.disconnect();
      } catch {
        // ignore
      }
      this.source = null;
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
    if (this.audioCtx) {
      try {
        void this.audioCtx.close?.();
      } catch {
        // ignore
      }
      this.audioCtx = null;
    }
    this.analyser = null;
    this.timeBuf = null;
    this.freqBuf = null;
  }

  dispose(): void {
    this.releaseResources();
    this.status = "idle";
  }
}
