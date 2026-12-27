import { type BroadcastChannelLike } from '../src/machine-worker/stopChannel.ts';

export class FakeChannel implements BroadcastChannelLike {
  readonly posted: unknown[] = [];
  readonly #listeners: ((event: { data: unknown }) => void)[] = [];
  closed = false;
  readonly bus: { channels: FakeChannel[] };
  constructor(bus: { channels: FakeChannel[] }) {
    this.bus = bus;
  }
  postMessage(message: unknown): void {
    this.posted.push(message);
    const data = structuredClone(message);
    for (const other of this.bus.channels) {
      if (other === this || other.closed) continue;
      queueMicrotask(() => other.deliver(data));
    }
  }
  addEventListener(_type: 'message', listener: (event: { data: unknown }) => void): void {
    this.#listeners.push(listener);
  }
  deliver(data: unknown): void {
    if (this.closed) return;
    for (const l of this.#listeners) l({ data });
  }
}
