/** Who waits for the M5 and M9 of an idle Spindle off: they are queued lines, not a realtime byte. */
import type { SessionEvent, SessionState } from './types.ts';

export class OffWrites {
  readonly #state: () => SessionState;
  readonly #waiting = new Map<object, (done: boolean) => void>();

  constructor(state: () => SessionState) {
    this.#state = state;
  }

  pending(): object[] {
    const { writing, queue } = this.#state();
    return [writing, ...queue].flatMap(line => line?.offWrite ? [line.offWrite] : []);
  }

  /** True once the transport wrote every one of `keys` on the `same` link; false when one of them was dropped unsent. */
  async written(keys: readonly object[], same: () => boolean): Promise<boolean> {
    const done = await Promise.all(keys.map(key => new Promise<boolean>(resolve => this.#waiting.set(key, resolve))));
    return done.every(Boolean) && same();
  }

  /** Before the reducer sees `event`: the line being written is the one it completes. */
  observe(event: SessionEvent): void {
    const { writing, epoch } = this.#state();
    if (writing?.offWrite && event.type === 'lineWritten' && event.seq === writing.seq && event.epoch === epoch) this.#settle(writing.offWrite, true);
  }

  /** After it: a line that left the queue without being written gets its answer too. */
  settleDropped(): void {
    if (this.#waiting.size === 0) return;
    const pending = new Set(this.pending());
    for (const key of [...this.#waiting.keys()]) if (!pending.has(key)) this.#settle(key, false);
  }

  #settle(key: object, done: boolean): void {
    this.#waiting.get(key)?.(done);
    this.#waiting.delete(key);
  }
}
