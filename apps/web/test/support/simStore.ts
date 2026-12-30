import type { Timeline } from './timeline.ts';

/** One durable blob. A crash can precede the commit or follow it before the acknowledgement. */
export class SimStore {
  readonly #sim: Timeline;
  #stored: Uint8Array | undefined;
  #null = false;

  constructor(sim: Timeline) { this.#sim = sim; }

  evict(): void { this.#stored = undefined; }
  nullReadback(enabled: boolean): void { this.#null = enabled; }
  read(): Uint8Array | undefined | null { return this.#stored && this.#null ? null : this.#stored?.slice(); }

  save(worker: string, bytes: Uint8Array, done: () => void, crash?: 'before' | 'after'): void {
    const snapshot = new Uint8Array(bytes);
    this.#sim.after(worker, 1, () => {
      if (crash === 'before') return this.#sim.kill(worker);
      this.#stored = snapshot;
      this.#sim.deliver(worker, done);
      if (crash === 'after') this.#sim.kill(worker);
    }, 'event');
  }
}
