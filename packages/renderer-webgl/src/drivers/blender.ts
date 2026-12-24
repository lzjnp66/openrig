import type { ParameterDef } from "@openrig/spec";
import {
  clampParam,
  ParameterDriver,
  ParameterRange,
  STANDARD_PARAM_RANGES,
} from "./types.js";

export interface DriverBlenderOptions {
  smoothingHz?: number;
  settleEpsilon?: number;
}

export class DriverBlender {
  private readonly drivers = new Map<string, ParameterDriver>();
  private readonly ranges = new Map<string, ParameterRange>();
  private readonly smoothedValues = new Map<string, number>();
  private readonly smoothingHz: number;
  private readonly settleEpsilon: number;

  constructor(parameters?: ParameterDef[], options?: DriverBlenderOptions) {
    this.smoothingHz = options?.smoothingHz ?? 14;
    this.settleEpsilon = options?.settleEpsilon ?? 1e-3;
    this.setParameters(parameters ?? []);
  }

  setParameters(parameters: ParameterDef[]): void {
    this.ranges.clear();
    for (const [id, range] of Object.entries(STANDARD_PARAM_RANGES)) {
      this.ranges.set(id, { ...range });
    }
    for (const p of parameters) {
      this.ranges.set(p.id, { min: p.min, max: p.max, default: p.default });
    }
  }

  addDriver(driver: ParameterDriver): void {
    this.drivers.set(driver.id, driver);
  }

  removeDriver(driverId: string): void {
    this.drivers.delete(driverId);
  }

  getDrivers(): ParameterDriver[] {
    return Array.from(this.drivers.values()).sort((a, b) => a.priority - b.priority);
  }

  reset(): void {
    this.smoothedValues.clear();
  }

  step(dt: number, manualOverrides?: Record<string, number>): Record<string, number> {
    const safeDt = Math.min(0.1, Math.max(0, Number.isFinite(dt) ? dt : 0));
    const targets = new Map<string, number>();

    for (const driver of this.getDrivers()) {
      if (driver.getStatus() !== "active") continue;
      let sample: Record<string, number>;
      try {
        sample = driver.sample(safeDt);
      } catch {
        continue;
      }
      if (!sample || typeof sample !== "object") continue;
      for (const [key, raw] of Object.entries(sample)) {
        if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
        targets.set(key, clampParam(raw, this.ranges.get(key)));
      }
    }

    const alpha =
      this.smoothingHz > 0 && safeDt > 0 ? 1 - Math.exp(-this.smoothingHz * safeDt) : 1;

    const output: Record<string, number> = {};

    for (const [key, target] of targets.entries()) {
      const range = this.ranges.get(key);
      const prev = this.smoothedValues.has(key)
        ? this.smoothedValues.get(key)!
        : alpha >= 1
          ? target
          : (range?.default ?? 0);
      const next = clampParam(prev + (target - prev) * alpha, range);
      this.smoothedValues.set(key, next);
      output[key] = next;
    }

    for (const [key, prev] of Array.from(this.smoothedValues.entries())) {
      if (targets.has(key)) continue;
      const range = this.ranges.get(key);
      const def = range?.default ?? 0;
      const next = prev + (def - prev) * alpha;
      if (Math.abs(next - def) <= this.settleEpsilon) {
        this.smoothedValues.delete(key);
      } else {
        const clamped = clampParam(next, range);
        this.smoothedValues.set(key, clamped);
        output[key] = clamped;
      }
    }

    if (manualOverrides) {
      for (const [key, raw] of Object.entries(manualOverrides)) {
        if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
        const clamped = clampParam(raw, this.ranges.get(key));
        this.smoothedValues.set(key, clamped);
        output[key] = clamped;
      }
    }

    return output;
  }
}
