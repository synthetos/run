/**
 * The 3D view's frame budget (render-budget, 2026-11-10). On a computer without GPU acceleration (a VM, a blocked
 * GPU, headless Chrome) the software WebGL renderer held the main thread about 0.7 s per frame during a job, so a
 * click on Pause or Stop job waited behind a frame. This scheduler is the renderer's `requestFrame`:
 *
 * - **On demand only.** Nothing is drawn unless something asked (the camera, the tool position, the carve, the path
 *   colours); several asks before a frame draw once. There is no loop while idle.
 * - **A cap during a job.** At most `JOB_FPS` frames a second while a job runs.
 * - **Light mode.** Software starts and stays light. Other renderers adapt one step at a time, down on
 *   sustained delays and back up only after a longer stretch of distinctly faster frames.
 *
 * Cost includes the canvas commit and any other work ahead of the MessageChannel task. It measures
 * main-thread delay, not GPU time. Judge runs by frame starts so one late task cannot supply the whole span.
 *
 * Pure: the clock and the frame hooks are passed in. The stop path never waits on it (workspace/pressAction.ts).
 */

/** Frames a second while a job runs, on a renderer that keeps up. */
export const JOB_FPS = 12;
/** Light mode: frames a second while a job runs. */
export const LIGHT_JOB_FPS = 2;
/** Light mode: at most this many frames a second otherwise (turning the view stays usable). */
export const LIGHT_IDLE_FPS = 10;
/** A frame slower than this counts as slow. */
export const SLOW_FRAME_MS = 50;
const FAST_FRAME_MS = 20;
const WARM_UP_FRAMES = 3;
const SLOW_SPAN_MS = 1250;
const FAST_SPAN_MS = 3000;
const MAX_IDLE_MS = 1000;
// Very costly frames must cut back even during warm-up or on a sparse stream.
const BLOCKING_MS = 250;
const PENALTY_MS = 5 * 60_000;
const RETRY_WINDOW_MS = 10_000;
const RECOVERY_SPANS = [FAST_SPAN_MS, FAST_SPAN_MS * 2, FAST_SPAN_MS * 4];
/** The drawing resolution steps (a fraction of the device pixel ratio). Light mode starts at the second. */
export const SCALES: readonly number[] = [1, 0.5, 0.35, 0.25];

export interface FrameClock {
  now(): number;
  /** Changes whenever the tab switches visibility. Null while hidden. */
  visiblePeriod?(): number | null;
  /** Runs `cb` at the next frame (requestAnimationFrame). */
  frame(cb: () => void): void;
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** Runs `cb` as a task after the current frame has been drawn and committed. */
  afterFrame(cb: () => void): void;
  /** Releases what the clock holds (its message channel). */
  dispose?(): void;
}

export type LightReason = 'software' | 'slow';

export interface BudgetState {
  readonly light: LightReason | null;
  /** The drawing resolution, a fraction of the device pixel ratio. */
  readonly scale: number;
  /** The last measured frame cost in ms, or null before the first frame. */
  readonly costMs: number | null;
}

export interface FrameBudgetOptions {
  /** The renderer is a software one (rendererKind.ts). */
  readonly software: boolean;
  /** Called when `light` or `scale` changes. */
  readonly onChange?: (state: BudgetState) => void;
  /** Called with each frame's measured cost, ms (diagnostics). */
  readonly onFrame?: (costMs: number) => void;
}

export class FrameBudget {
  readonly #clock: FrameClock;
  readonly #onChange: ((state: BudgetState) => void) | undefined;
  readonly #onFrame: ((costMs: number) => void) | undefined;
  #light: LightReason | null;
  #scaleIndex: number;
  #costMs: number | null = null;
  #framesSinceBlock = Infinity;
  #skippedFast = false;
  #lastUpgrade = Number.NEGATIVE_INFINITY;
  readonly #failures = new Map<number, { count: number; at: number }>();
  #period: number | null | undefined;
  #generation = 0;
  #warm = WARM_UP_FRAMES;
  #runStart = 0;
  #lastEnd = 0;
  #samples = 0;
  #direction = 0;
  #job = false;
  #pending = false;
  #timer: unknown = null;
  #lastStart = Number.NEGATIVE_INFINITY;
  #draw: (() => void) | null = null;
  #disposed = false;
  /** Frames drawn (tests and diagnostics). */
  drawn = 0;

  constructor(clock: FrameClock, options: FrameBudgetOptions) {
    this.#clock = clock;
    this.#onChange = options.onChange;
    this.#onFrame = options.onFrame;
    this.#light = options.software ? 'software' : null;
    this.#scaleIndex = options.software ? 1 : 0;
  }

  get state(): BudgetState {
    return { light: this.#light, scale: SCALES[this.#scaleIndex] ?? 1, costMs: this.#costMs };
  }

  /** The shortest time between two frame starts now, in ms (0: the next frame). */
  get intervalMs(): number {
    if (this.#light !== null) return 1000 / (this.#job ? LIGHT_JOB_FPS : LIGHT_IDLE_FPS);
    return this.#job ? 1000 / JOB_FPS : 0;
  }

  /** The renderer's `requestFrame`: one frame for any number of asks, never sooner than the budget allows. */
  readonly requestFrame = (draw: () => void): void => {
    this.#draw = draw;
    if (this.#pending || this.#disposed) return;
    this.#pending = true;
    const wait = this.#lastStart + this.intervalMs - this.#clock.now();
    if (wait > 0) {
      this.#timer = this.#clock.setTimeout(() => {
        this.#timer = null;
        this.#clock.frame(this.#run);
      }, wait);
    } else {
      this.#clock.frame(this.#run);
    }
  };

  setJobRunning(running: boolean): void {
    this.#job = running;
  }

  /** Ignore the transition itself, including measurements still queued for the previous drawing. */
  warmUp(): void {
    if (this.#light === 'software') return;
    this.#generation++;
    this.#warm = WARM_UP_FRAMES;
    this.#samples = 0;
  }

  dispose(): void {
    this.#disposed = true;
    if (this.#timer !== null) this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
    this.#draw = null;
    this.#clock.dispose?.();
  }

  readonly #run = (): void => {
    this.#pending = false;
    const draw = this.#draw;
    if (this.#disposed || draw === null) return;
    const start = this.#clock.now();
    const period = this.#clock.visiblePeriod?.();
    if (period !== this.#period) {
      this.#period = period;
      this.warmUp();
    }
    const generation = this.#generation;
    this.#lastStart = start;
    this.drawn++;
    draw();
    this.#clock.afterFrame(() => {
      if (generation !== this.#generation || period === null || period !== this.#clock.visiblePeriod?.()) return;
      this.#measured(start, this.#clock.now());
    });
  };

  #measured(start: number, end: number): void {
    if (this.#disposed) return;
    const cost = end - start;
    this.#costMs = cost;
    this.#onFrame?.(cost);
    if (this.#light === 'software') {
      // Keep the original fast cutback for known software. Never try a higher resolution here.
      this.#samples = cost > SLOW_FRAME_MS ? this.#samples + 1 : 0;
      if (this.#samples >= 2) this.#step(1);
      return;
    }
    // Two blocking draws in the last three calls are enough, even across warm-up.
    const recentBlock = this.#framesSinceBlock <= 1;
    this.#framesSinceBlock = cost >= BLOCKING_MS ? 0 : this.#framesSinceBlock + 1;
    if (recentBlock && cost >= BLOCKING_MS) {
      this.#step(1);
      return;
    }
    if (this.#warm > 0) {
      this.#warm--;
      return;
    }
    this.#adapt(start, end, cost);
  }

  #adapt(start: number, end: number, cost: number): void {
    const direction = cost > SLOW_FRAME_MS ? 1 : cost < FAST_FRAME_MS ? -1 : 0;
    if (this.#bridgeDelay(direction, start)) return;
    if (direction !== this.#direction || (direction < 0 && start - this.#lastEnd > MAX_IDLE_MS)) this.#samples = 0;
    this.#direction = direction;
    this.#lastEnd = end;
    if (direction === 0) return;
    if (this.#samples === 0) this.#runStart = start;
    this.#samples++;
    const span = start - this.#runStart;
    if (direction > 0) {
      if (this.#samples >= 5 && span >= SLOW_SPAN_MS) this.#step(1);
    } else if (this.#samples >= 8 && span >= this.#recoverySpan()) this.#step(-1);
  }

  #bridgeDelay(direction: number, start: number): boolean {
    // A cheap intervening redraw does not erase sustained delays. Only
    // slow samples count toward a cutback. Recovery still needs a clean run.
    const gap = start - this.#lastEnd;
    if (this.#skippedFast && gap > MAX_IDLE_MS) this.#samples = 0;
    this.#skippedFast = this.#direction > 0 && this.#samples > 0 && direction <= 0 && gap <= MAX_IDLE_MS && !this.#skippedFast;
    return this.#skippedFast;
  }

  #recentFailures(level: number): number {
    const failure = this.#failures.get(level);
    return failure && this.#clock.now() - failure.at < PENALTY_MS ? failure.count : 0;
  }

  #recoverySpan(): number {
    const attempts = this.#recentFailures(this.#scaleIndex - 1);
    return RECOVERY_SPANS[attempts] ?? Number.POSITIVE_INFINITY;
  }

  #step(direction: number): void {
    this.#samples = 0;
    this.#framesSinceBlock = Infinity;
    const next = this.#scaleIndex + direction;
    if (next < 0 || next >= SCALES.length) return;
    // Temporarily retire only the level that repeatedly failed. Lower levels can still recover.
    const now = this.#clock.now();
    if (direction > 0 && now - this.#lastUpgrade <= RETRY_WINDOW_MS) {
      this.#failures.set(this.#scaleIndex, { count: this.#recentFailures(this.#scaleIndex) + 1, at: now });
    }
    this.#lastUpgrade = direction < 0 ? now : Number.NEGATIVE_INFINITY;
    this.#scaleIndex = next;
    if (this.#light !== 'software') this.#light = next === 0 ? null : 'slow';
    this.warmUp();
    this.#onChange?.(this.state);
  }
}

/** The browser's clock and frame hooks. */
export function browserFrameClock(): FrameClock {
  const channel = new MessageChannel();
  let period = 0;
  const changed = () => { period++; };
  globalThis.document?.addEventListener('visibilitychange', changed);
  const queue: (() => void)[] = [];
  channel.port1.onmessage = () => { queue.shift()?.(); };
  return {
    now: () => performance.now(),
    visiblePeriod: () => globalThis.document?.hidden ? null : period,
    frame: (cb) => { requestAnimationFrame(() => cb()); },
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (handle) => { clearTimeout(handle as ReturnType<typeof setTimeout>); },
    afterFrame: (cb) => {
      queue.push(cb);
      channel.port2.postMessage(null);
    },
    dispose: () => {
      globalThis.document?.removeEventListener('visibilitychange', changed);
      channel.port1.close();
      channel.port2.close();
      queue.length = 0;
    },
  };
}
