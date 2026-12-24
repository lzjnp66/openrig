import { DriverStatus, ParameterDriver } from "./types.js";

export interface PresetBlendDriverOptions {
  id?: string;
  priority?: number;
}

export class PresetBlendDriver implements ParameterDriver {
  readonly id: string;
  readonly kind = "preset" as const;
  readonly priority: number;

  private values: Record<string, number> | null = null;
  private status: DriverStatus = "idle";

  constructor(options?: PresetBlendDriverOptions) {
    this.id = options?.id ?? "preset";
    this.priority = options?.priority ?? 50;
  }

  getStatus(): DriverStatus {
    return this.status;
  }

  getError(): string | null {
    return null;
  }

  setPreset(values: Record<string, number> | null): void {
    if (values) {
      this.values = { ...values };
      this.status = "active";
    } else {
      this.values = null;
      this.status = "idle";
    }
  }

  async connect(): Promise<void> {
    // Activated via setPreset()
  }

  sample(): Record<string, number> {
    if (this.status !== "active" || !this.values) return {};
    return { ...this.values };
  }

  dispose(): void {
    this.values = null;
    this.status = "idle";
  }
}
