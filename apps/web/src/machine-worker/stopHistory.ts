import { STOP_PROTOCOL_VERSION, type StopAck, type StopRequest } from './stopChannel.ts';

type Answer = (accepted: StopAck['accepted']) => void;
type Route = 'channel' | 'port';
type Listener = { copies: number; post: (ack: StopAck) => void };

/** One history per worker. After eviction or worker restart an old ID/action pair can stop again.
 * Pending writes have their own deadline and never displace a completed receipt. */
export class StopHistory {
  onNewStop?:()=>void;
  readonly #pending = new Map<string, Map<Route, Listener>>();
  readonly #completed = new Map<string, StopAck>();

  /** Only the first delivery gets a write callback. Copies share its deadline and result. */
  begin(request: StopRequest, machine: string, post: Listener['post'], route: Route = 'channel'): Answer | null {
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
      const listener = pending.get(route);
      if (listener) listener.copies++;
      else pending.set(route, { copies: 1, post });
      return null;
    }
    this.onNewStop?.();
    const entry = new Map<Route, Listener>([[route, { copies: 1, post }]]);
    this.#pending.set(key, entry);
    return accepted => {
      this.#pending.delete(key);
      const ack = { ...header, accepted };
      this.#completed.set(key, ack);
      if (this.#completed.size > 1024) {
        const oldest = this.#completed.keys().next();
        if (!oldest.done) this.#completed.delete(oldest.value);
      }
      for (const listener of entry.values()) {
        for (let i = 0; i < listener.copies; i++) listener.post(ack);
      }
    };
  }
}
