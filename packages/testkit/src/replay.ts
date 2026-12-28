/**
 * `ReplayTransport` (ROADMAP P0-11; OLD-TP §9.1 item 4 "simulator
 * conformance: one suite runs against SimTransport and ReplayTransport").
 *
 * A recording is the exact exchange from a bench run (or from a simulator
 * transcript): what the host must write, in order, and what the controller
 * sent back and when. Replaying it to host code checks that the host still
 * writes exactly the recorded bytes in the recorded order, and feeds it the
 * recorded replies. Any write that differs, comes early, or comes after the
 * end is a divergence: the transport fails loudly and never guesses.
 *
 * The transport shape follows OLD-TP §4.2 (`writeLine`, an async-iterable
 * `readable`, no `abort()`). The canonical `Transport` interface is in
 * `machine` (P0-12); `TransportLike` is the same shape, and
 * packages/machine/test/replay-conformance.test.ts checks that a
 * `ReplayTransport` is a `Transport` and runs behind `GuardedTransport`.
 * (The test kit does not import `machine`: RUN_PLAN §5.3.)
 *
 * Bench recordings are stored as JSONL, one `{t, dir, hex}` object per line
 * (OLD ROADMAP P0-12): `recordingFromJsonl` turns one into a `Recording`.
 */
import './marker.ts';
import { escapeBytes } from './bytes.ts';
import type { Clock } from './clock.ts';
import type { Recording } from './recording.ts';
import { ReplayDivergenceError, type ReplayDivergence } from './replayDivergence.ts';

export { ReplayDivergenceError, type ReplayDivergence };
export { recordingFromJsonl, recordingFromTranscript, RecordingFormatError, type Recording, type RecordingStep, type JsonlRecordingLine } from './recording.ts';

export interface TransportLike {
  open(options: { readonly baudRate: number; readonly flowControl: 'none' | 'hardware'; readonly bufferSize: number }): Promise<void>;
  /** Exactly one complete line, or one realtime byte group. */
  writeLine(line: Uint8Array): Promise<void>;
  readonly readable: AsyncIterable<Uint8Array>;
  close(): Promise<void>;
  onDisconnect(callback: () => void): void;
  info(): { readonly kind: 'serial' | 'sim' | 'replay'; readonly usbVendorId?: number; readonly usbProductId?: number };
}

export class ReplayTransport implements TransportLike {
  readonly recording: Recording;
  readonly #clock: Clock;
  #index = 0;
  #open = false;
  #disconnected = false;
  #divergence: ReplayDivergence | null = null;
  #timer: number | undefined;
  readonly #queue: Uint8Array[] = [];
  #waiters: { resolve: (r: IteratorResult<Uint8Array>) => void; reject: (e: unknown) => void }[] = [];
  readonly #disconnectListeners: (() => void)[] = [];

  constructor(recording: Recording, options: { readonly clock: Clock }) {
    this.recording = recording;
    this.#clock = options.clock;
  }

  /** The first divergence, or null while the host matches the recording. */
  get divergence(): ReplayDivergence | null {
    return this.#divergence;
  }

  /** True once every step has been consumed. */
  get finished(): boolean {
    return this.#index >= this.recording.steps.length;
  }

  async open(): Promise<void> {
    if (this.#open) throw new Error('already open');
    this.#open = true;
    this.#advance();
  }

  async writeLine(line: Uint8Array): Promise<void> {
    if (this.#divergence !== null) throw new ReplayDivergenceError(this.#divergence);
    const actual = escapeBytes(line);
    // A write before open() or after close() never reaches a real port: it is a host bug, not a match.
    if (!this.#open) this.#diverge({ step: this.#index, reason: 'write-while-closed', actual });
    if (this.#disconnected) this.#diverge({ step: this.#index, reason: 'write-after-disconnect', actual });
    const step = this.recording.steps[this.#index];
    if (step === undefined) this.#diverge({ step: this.#index, reason: 'write-past-end', actual });
    else if (!('expect' in step)) this.#diverge({ step: this.#index, reason: 'write-before-expected', actual });
    else if (!equal(step.expect, line)) this.#diverge({ step: this.#index, reason: 'unexpected-bytes', expected: escapeBytes(step.expect), actual });
    else {
      this.#index++;
      this.#advance();
    }
  }

  get readable(): AsyncIterable<Uint8Array> {
    return {
      [Symbol.asyncIterator]: () => ({
        next: () => this.#next(),
        return: async () => ({ done: true, value: undefined }),
      }),
    };
  }

  async close(): Promise<void> {
    this.#open = false;
    if (this.#timer !== undefined) this.#clock.clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#endReaders();
  }

  onDisconnect(callback: () => void): void {
    this.#disconnectListeners.push(callback);
  }

  info(): { readonly kind: 'replay' } {
    return { kind: 'replay' };
  }

  #diverge(d: ReplayDivergence): never {
    this.#divergence = d;
    const error = new ReplayDivergenceError(d);
    for (const w of this.#waiters) w.reject(error);
    this.#waiters = [];
    throw error;
  }

  /** Run emit and disconnect steps on the clock until the next expect (or the end). */
  #advance(): void {
    if (!this.#open || this.#timer !== undefined) return;
    const step = this.recording.steps[this.#index];
    if (step === undefined) return;
    if ('expect' in step) return;
    this.#timer = this.#clock.setTimeout(() => {
      this.#timer = undefined;
      this.#index++;
      if ('emit' in step) this.#push(step.emit.slice());
      else {
        this.#disconnected = true;
        for (const l of this.#disconnectListeners) l();
        this.#endReaders();
        return;
      }
      this.#advance();
    }, step.afterMs ?? 0);
  }

  #push(chunk: Uint8Array): void {
    const waiter = this.#waiters.shift();
    if (waiter !== undefined) waiter.resolve({ done: false, value: chunk });
    else this.#queue.push(chunk);
  }

  #next(): Promise<IteratorResult<Uint8Array>> {
    if (this.#divergence !== null) return Promise.reject(new ReplayDivergenceError(this.#divergence));
    const chunk = this.#queue.shift();
    if (chunk !== undefined) return Promise.resolve({ done: false, value: chunk });
    if (this.#disconnected || !this.#open) return Promise.resolve({ done: true, value: undefined });
    return new Promise((resolve, reject) => this.#waiters.push({ resolve, reject }));
  }

  #endReaders(): void {
    for (const w of this.#waiters) w.resolve({ done: true, value: undefined });
    this.#waiters = [];
  }
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
