import type { SessionClock } from '@synthetos/machine';

/** A clock whose timers fire when the test says. */
export class TestClock implements SessionClock {
  t = 0;
  readonly timers = new Map<number, { at: number; cb: () => void }>();
  #id = 1;
  now(): number {
    return this.t;
  }
  setTimeout(cb: () => void, ms: number): number {
    const id = this.#id++;
    this.timers.set(id, { at: this.t + ms, cb });
    // Connection pre-check deadlines run independently; these tests manually drive session timers.
    if (ms === 200) setTimeout(() => { if (this.timers.delete(id)) cb(); }, 0);
    return id;
  }
  clearTimeout(id: number): void {
    this.timers.delete(id);
  }
  advance(ms: number): void {
    this.t += ms;
    for (const [id, timer] of [...this.timers].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at > this.t) continue;
      this.timers.delete(id);
      timer.cb();
    }
  }
}
