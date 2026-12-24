export type DriverStatus = "idle" | "connecting" | "active" | "error";

export type DriverKind = "mouse" | "mic" | "webcam" | "preset" | "custom";

export interface ParameterRange {
  min: number;
  max: number;
  default?: number;
}

export interface ParameterDriver {
  readonly id: string;
  readonly kind: DriverKind;
  readonly priority: number;
  getStatus(): DriverStatus;
  getError(): string | null;
  connect(): Promise<void>;
  sample(dt: number): Record<string, number>;
  dispose(): void;
}

export const STANDARD_PARAM_RANGES: Record<string, ParameterRange> = {
  ParamAngleX: { min: -30, max: 30, default: 0 },
  ParamAngleY: { min: -30, max: 30, default: 0 },
  ParamAngleZ: { min: -30, max: 30, default: 0 },
  ParamEyeLOpen: { min: 0, max: 1, default: 1 },
  ParamEyeROpen: { min: 0, max: 1, default: 1 },
  ParamEyeBallX: { min: -1, max: 1, default: 0 },
  ParamEyeBallY: { min: -1, max: 1, default: 0 },
  ParamMouthOpenY: { min: 0, max: 1, default: 0 },
  ParamMouthForm: { min: -1, max: 1, default: 0 },
  ParamBreath: { min: 0, max: 1, default: 0 },
  ParamWind: { min: -1, max: 1, default: 0 },
};

export function clampParam(value: number, range?: ParameterRange): number {
  if (!range) return value;
  if (value < range.min) return range.min;
  if (value > range.max) return range.max;
  return value;
}
