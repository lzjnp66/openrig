import { DriverStatus, ParameterDriver } from "./types.js";

export interface MouseGazeDriverOptions {
  id?: string;
  priority?: number;
  rangeX?: number;
  rangeY?: number;
  eyeBallScale?: number;
  attachWindowListener?: boolean;
}

function clampUnit(value: number): number {
  if (value < -1) return -1;
  if (value > 1) return 1;
  return value;
}

export class MouseGazeDriver implements ParameterDriver {
  readonly id: string;
  readonly kind = "mouse" as const;
  readonly priority: number;

  private readonly rangeX: number;
  private readonly rangeY: number;
  private readonly eyeBallScale: number;
  private readonly attachWindowListener: boolean;

  private nx = 0;
  private ny = 0;
  private status: DriverStatus = "idle";
  private error: string | null = null;
  private listener: ((e: PointerEvent) => void) | null = null;

  constructor(options?: MouseGazeDriverOptions) {
    this.id = options?.id ?? "mouse";
    this.priority = options?.priority ?? 10;
    this.rangeX = options?.rangeX ?? 30;
    this.rangeY = options?.rangeY ?? 30;
    this.eyeBallScale = options?.eyeBallScale ?? 0.85;
    this.attachWindowListener = options?.attachWindowListener ?? true;
  }

  getStatus(): DriverStatus {
    return this.status;
  }

  getError(): string | null {
    return this.error;
  }

  setNormalizedTarget(nx: number, ny: number): void {
    if (Number.isFinite(nx)) this.nx = clampUnit(nx);
    if (Number.isFinite(ny)) this.ny = clampUnit(ny);
  }

  resetTarget(): void {
    this.nx = 0;
    this.ny = 0;
  }

  async connect(): Promise<void> {
    this.error = null;
    this.status = "active";
    if (this.attachWindowListener && !this.listener && typeof window !== "undefined") {
      this.listener = (e: PointerEvent) => {
        const w = Math.max(1, window.innerWidth);
        const h = Math.max(1, window.innerHeight);
        this.setNormalizedTarget((e.clientX / w) * 2 - 1, (e.clientY / h) * 2 - 1);
      };
      window.addEventListener("pointermove", this.listener);
    }
  }

  sample(): Record<string, number> {
    if (this.status !== "active") return {};
    return {
      ParamAngleX: this.nx * this.rangeX,
      ParamAngleY: this.ny * this.rangeY,
      ParamEyeBallX: this.nx * this.eyeBallScale,
      ParamEyeBallY: -this.ny * this.eyeBallScale,
    };
  }

  dispose(): void {
    if (this.listener && typeof window !== "undefined") {
      window.removeEventListener("pointermove", this.listener);
      this.listener = null;
    }
    this.resetTarget();
    this.status = "idle";
  }
}
