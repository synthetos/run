import { STOP_PROTOCOL_VERSION, type StopAck, type StopRequest } from './stopChannel.ts';

type Receipt = { action: StopRequest['action']; ack: StopAck };
type Answer = (accepted: StopAck['accepted']) => void;

/** One history per worker. After eviction or worker restart an old ID can stop again.
 * Pending writes have their own deadline and never displace a completed receipt. */
export class StopHistory {
  readonly #pending = new Map<string, { action: StopRequest['action']; copies: number }>();
  readonly #completed = new Map<string, Receipt>();

  /** Only the first delivery gets a write callback. Copies share its deadline and result. */
  begin(request: StopRequest, machine: string, post: (ack: StopAck) => void): Answer | null {
    const { id, action } = request;
    const header = { v: STOP_PROTOCOL_VERSION, kind: 'stop-ack', id, machine } as const;
    const pending = this.#pending.get(id);
    const done = this.#completed.get(id);
    const previous = pending ?? done;
    if (previous && previous.action !== action) {
      post({ ...header, accepted: false });
      return null;
    }
    if (done) {
      post(done.ack);
      return null;
    }
    if (pending) {
      pending.copies++;
      return null;
    }
    const entry = { action, copies: 1 };
    this.#pending.set(id, entry);
    return accepted => {
      this.#pending.delete(id);
      const ack = { ...header, accepted };
      this.#completed.set(id, { action, ack });
      if (this.#completed.size > 1024) {
        const oldest = this.#completed.keys().next();
        if (!oldest.done) this.#completed.delete(oldest.value);
      }
      for (let i = 0; i < entry.copies; i++) post(ack);
    };
  }
}
