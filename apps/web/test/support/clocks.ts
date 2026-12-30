export type Clock = { frozen: boolean; stalled: boolean; elapsed: number; rate: number; fraction: number; align: number };
export const SCALE = 1_000_000;

export function time(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('invalid simulation time');
  return value;
}

export class Clocks {
  readonly #clocks = new Map<string, Clock>();
  readonly #adjustments = new Map<string, number>();
  readonly #drift = new Map<string, { ppm: number; fraction: number }>();
  readonly #origin: number;
  protected wallMs = 0;

  constructor(seed: number) { this.#origin = seed >>> 0; }

  protected clock(name: string): Clock {
    let clock = this.#clocks.get(name);
    if (!clock) {
      let offset = this.#origin;
      for (const c of name) offset = Math.imul(offset ^ c.charCodeAt(0), 16777619);
      clock = { frozen: false, stalled: false, elapsed: this.wallMs + (offset >>> 0), rate: SCALE, fraction: 0, align: 1 };
      this.#clocks.set(name, clock);
    }
    return clock;
  }

  now(name: string): number { return this.clock(name).elapsed; }
  // Wall time keeps advancing through a local monotonic freeze.
  wall(name: string): number { return this.wallMs + (this.#adjustments.get(name) ?? 0); }

  // Wall oscillator only. Authority deadlines always use the monotonic clock.
  skewWall(name: string, ppm: number): void {
    if (!Number.isSafeInteger(ppm) || ppm <= -SCALE) throw new RangeError('invalid wall skew');
    this.#drift.set(name, { ppm, fraction: this.#drift.get(name)?.fraction ?? 0 });
  }

  adjustWall(name: string, delta: number): void {
    const value = this.wall(name) + delta;
    if (!Number.isSafeInteger(value)) throw new RangeError('invalid wall adjustment');
    this.#adjustments.set(name, value - this.wallMs);
  }

  skew(name: string, ppm: number): void {
    if (!Number.isSafeInteger(ppm) || ppm <= -SCALE) throw new RangeError('invalid clock skew');
    this.clock(name).rate = time(SCALE + ppm);
  }
  jump(name: string, ms: number): void {
    const clock = this.clock(name);
    clock.elapsed = time(clock.elapsed + time(ms));
  }
  pause(name: string): void { this.clock(name).frozen = true; }
  resume(name: string): void { this.clock(name).frozen = false; }
  // A stalled loop keeps measuring time. Overdue callbacks run on release.
  stall(name: string, blocked: boolean): void { this.clock(name).stalled = blocked; }

  align(name: string, ms: number): void { this.clock(name).align = time(ms) || 1; }

  protected elapse(ms: number): void {
    this.wallMs = time(this.wallMs + ms);
    for (const [name, drift] of this.#drift) {
      const ticks = time(ms * (SCALE + drift.ppm) + drift.fraction);
      this.adjustWall(name, Math.floor(ticks / SCALE) - ms);
      drift.fraction = ticks % SCALE;
    }
    for (const clock of this.#clocks.values()) {
      if (clock.frozen) continue;
      const ticks = time(ms * clock.rate + clock.fraction);
      clock.elapsed = time(clock.elapsed + Math.floor(ticks / SCALE));
      clock.fraction = ticks % SCALE;
    }
  }

}
