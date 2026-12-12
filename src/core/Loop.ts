/**
 * Fixed-timestep game loop.
 *
 * Simulation runs at a constant rate (deterministic physics regardless of the
 * display's refresh rate); rendering runs once per animation frame and gets an
 * interpolation factor `alpha` for smooth motion between simulation steps.
 */
export interface LoopCallbacks {
  /** Fixed-step simulation. `dt` is always `stepSeconds`. */
  fixedUpdate(dt: number): void;
  /** Once per rendered frame. `frameDt` is real elapsed time (clamped). */
  render(alpha: number, frameDt: number): void;
}

export class Loop {
  private accumulator = 0;
  private last = 0;
  private rafId = 0;
  private running = false;

  /** Hard cap on catch-up steps so a long stall (tab switch) can't spiral. */
  private static readonly MAX_STEPS_PER_FRAME = 5;
  private static readonly MAX_FRAME_DT = 0.25;

  constructor(
    private readonly callbacks: LoopCallbacks,
    readonly stepSeconds = 1 / 60,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);

    const frameDt = Math.min((now - this.last) / 1000, Loop.MAX_FRAME_DT);
    this.last = now;
    this.accumulator += frameDt;

    let steps = 0;
    while (this.accumulator >= this.stepSeconds && steps < Loop.MAX_STEPS_PER_FRAME) {
      this.callbacks.fixedUpdate(this.stepSeconds);
      this.accumulator -= this.stepSeconds;
      steps++;
    }
    if (steps === Loop.MAX_STEPS_PER_FRAME) this.accumulator = 0; // drop backlog

    this.callbacks.render(this.accumulator / this.stepSeconds, frameDt);
  };
}
