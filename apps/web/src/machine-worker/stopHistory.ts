import { STOP_PROTOCOL_VERSION, type StopAck, type StopRequest } from './stopChannel.ts';

type Answer = (accepted: StopAck['accepted']) => void;

/** One history per worker. After eviction or worker restart an old ID/action pair can stop again.
 * Pending writes have their own deadline and never displace a completed receipt. */
export class StopHistory {
  readonly #pending = new Map<string, { copies: number }>();
  readonly #completed = new Map<string, StopAck>();

  /** Only the first delivery gets a write callback. Copies share its deadline and result. */
  begin(request: StopRequest, machine: string, post: (ack: StopAck) => void): Answer | null {
    const { id, action } = request;
    const header = { v: STOP_PROTOCOL_VERSION, kind: 'stop-ack', id, machine } as const;
    // Action names contain no colon. A Pause must never suppress a Stop job with the same ID.
    const key = `${action}:${id}`;
    const pending = this.#pending.get(key);
    const done = this.#completed.get(key);
    if (done) {
      post(done);
      return null;
    }
    if (pending) {
      pending.copies++;
      return null;
    }
    const entry = { copies: 1 };
    this.#pending.set(key, entry);
    return accepted => {
      this.#pending.delete(key);
      const ack = { ...header, accepted };
      this.#completed.set(key, ack);
      if (this.#completed.size > 1024) {
        const oldest = this.#completed.keys().next();
        if (!oldest.done) this.#completed.delete(oldest.value);
      }
      for (let i = 0; i < entry.copies; i++) post(ack);
    };
  }
}
