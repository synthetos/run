/** Queue controller bytes in wire order, including the simulated bridge delay. */
import './marker.ts';
import type { Clock } from './clock.ts';
import type { ByteFaults } from './faults.ts';
import type { Transcript } from './transcript.ts';

interface HostLink {
  readonly clock: Clock;
  readonly transcript: Transcript;
  readonly connected: boolean;
  disconnect(reason: string): void;
}

type DataListener = (chunk: Uint8Array) => void;

export class HostDelivery {
  readonly #link: HostLink;
  readonly #origin: number;
  readonly #latencyMs: number;
  readonly #toHost: ByteFaults;
  #toHostPending: { byte: number; readyAt: number }[] = [];
  #toHostFlushTimer: number | undefined;
  readonly #dataListeners = new Set<DataListener>();

  constructor(link: HostLink, faults: ByteFaults, origin: number, latencyMs: number) {
    this.#link = link;
    this.#toHost = faults;
    this.#origin = origin;
    this.#latencyMs = latencyMs;
  }

  onHostData(listener: DataListener): () => void {
    this.#dataListeners.add(listener);
    return () => this.#dataListeners.delete(listener);
  }

  cancel(): void {
    this.#toHostPending = [];
    if (this.#toHostFlushTimer !== undefined) this.#link.clock.clearTimeout(this.#toHostFlushTimer);
    this.#toHostFlushTimer = undefined;
  }

  #rel(): number {
    return this.#link.clock.now() - this.#origin;
  }

  queue(byte: number, leftUartAt: number): void {
    const readyAt = leftUartAt + this.#toHost.latencyAt(leftUartAt - this.#origin);
    this.#toHostPending.push({ byte, readyAt });
    if (this.#toHostFlushTimer === undefined) this.#armFlush();
  }

  /** One timer for the oldest byte on its way to the host; at least a millisecond after an early fire. */
  #armFlush(firedEarly = false): void {
    const first = this.#toHostPending[0];
    if (first === undefined) return;
    const at = first.readyAt + this.#latencyMs;
    const wait = Math.max(0, at - this.#link.clock.now());
    this.#toHostFlushTimer = this.#link.clock.setTimeout(() => this.#flushToHost(), firedEarly && wait < 1 ? 1 : wait);
  }

  #flushToHost(): void {
    this.#toHostFlushTimer = undefined;
    if (!this.#link.connected) return;
    const now = this.#link.clock.now();
    const out: number[] = [];
    while (this.#toHostPending.length > 0 && (this.#toHostPending[0] as { readyAt: number }).readyAt <= now) {
      const { byte } = this.#toHostPending.shift() as { byte: number };
      const fate = this.#toHost.next(byte);
      for (const note of fate.notes) this.#link.transcript.record({ t: this.#rel(), kind: 'fault', note });
      if (fate.disconnect) {
        this.#deliver(out);
        this.#link.disconnect('fault plan: disconnect');
        return;
      }
      out.push(...fate.deliver);
    }
    this.#deliver(out);
    if (this.#toHostPending.length > 0) this.#armFlush(out.length === 0);
  }

  #deliver(out: number[]): void {
    if (out.length === 0) return;
    const chunk = Uint8Array.from(out);
    this.#link.transcript.record({ t: this.#rel(), kind: 'host-read', data: chunk.slice() });
    for (const l of [...this.#dataListeners]) l(chunk.slice());
  }
}
