import type { Watch } from './messages.ts';

/** Integer milliseconds of credit. Never accumulate a sleep-sized burst. */
export function frameBudget(rate = 20, burst = 8) {
  const cost = 1000 / rate;
  const capacity = burst * cost;
  let credit = capacity;
  let last = 0;
  return (now: number): boolean => {
    credit = Math.min(capacity, credit + now - last);
    last = now;
    if (credit < cost) return false;
    credit -= cost;
    return true;
  };
}

/** Keep the latest status at its actual position relative to surviving logs.
 * A full FIFO rejects new logs. Only one drain task is scheduled at a time. */
export class Outbox {
  readonly #budget = frameBudget();
  #waiting: Watch[] = [];
  #scheduled = false;
  #retry: ReturnType<typeof setTimeout> | undefined;

  push(message: Watch, schedule: () => void): boolean {
    if (message.kind === 'status') this.#waiting = this.#waiting.filter(item => item.kind !== 'status');
    else if (this.#waiting.filter(item => item.kind === 'log').length >= 12) return false;
    this.#waiting.push(message);
    if (!this.#scheduled) {
      this.#scheduled = true;
      schedule();
    }
    return true;
  }

  async drain(send: (message: Watch) => Promise<void>, schedule: () => void): Promise<void> {
    if (!this.#budget(performance.now())) {
      this.#retry = setTimeout(schedule, 50);
      return;
    }
    const first = this.#waiting.shift() as Watch;
    await send(first);
    // Yield to incoming traffic and heartbeats between records.
    if (this.#waiting.length > 0) schedule();
    else this.#scheduled = false;
  }

  clear(): void {
    clearTimeout(this.#retry);
    this.#waiting = [];
  }
}
