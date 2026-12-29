import type { SessionClock } from './sessionOptions.ts';

// SAFETY H17. The worker owns the clock. A queued message, including a hide,
// cannot move an already elapsed deadline forward.
const SILENCE_MS = 5000;
export class PageWatch {
  #epoch = -1;
  #sequence = -1;
  #visible = true;
  #running = false;
  #timer: number | undefined;
  #deadline = 0;
  readonly #clock: SessionClock;
  readonly #fault: (at: number) => void;
  constructor(clock: SessionClock, fault: (at: number) => void) {
    this.#clock = clock;
    this.#fault = fault;
  }

  // Until the first message of this epoch the watchdog runs, but the page
  // has not yet given positive evidence for a visible-only action.
  get visible(): boolean { return this.#sequence >= 0 && this.#visible; }

  sync(epoch: number, running: boolean): void {
    if (epoch !== this.#epoch) {
      this.#epoch = epoch;
      this.#sequence = -1;
      this.#visible = true;
    } else if (running === this.#running) return;
    this.#running = running;
    this.#schedule();
  }

  pulse(epoch: number, sequence: number, visible: boolean): void {
    this.check();
    if (epoch !== this.#epoch || sequence <= this.#sequence) return;
    this.#sequence = sequence;
    this.#visible = visible;
    this.#schedule();
  }

  check(): boolean {
    if (this.#timer === undefined) return false;
    const now = this.#clock.now();
    if (now < this.#deadline) return false;
    this.#running = false;
    this.#schedule();
    this.#fault(now);
    return true;
  }

  #schedule(): void {
    if (this.#timer !== undefined) this.#clock.clearTimeout(this.#timer);
    this.#timer = undefined;
    if (!this.#running || !this.#visible) return;
    this.#deadline = this.#clock.now() + SILENCE_MS;
    this.#arm(SILENCE_MS);
  }

  #arm(delay: number): void {
    this.#timer = this.#clock.setTimeout(() => {
      const left = this.#deadline - this.#clock.now();
      if (left > 0) this.#arm(left);
      else this.check();
    }, delay);
  }
}
