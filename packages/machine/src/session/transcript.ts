import { describe } from './describe.ts';
import { EventLogTruncatedError, type EventLog } from '../eventLog.ts';
import type { SessionClock } from './sessionOptions.ts';
export type TranscriptExport =
  | { readonly ok: true; readonly jsonl: string; readonly events: number }
  | { readonly ok: false; readonly reason: string };

type Result = TranscriptExport & { readonly cursor?: number };
const unavailable = (reason: string): Result => ({ ok: false, reason });

/** The report keeps a cursor, never a second log. A new report supersedes the old cursor. */
export class TranscriptReader {
  readonly #clock: SessionClock;
  readonly #current: () => EventLog | null;
  #cursor = 0;
  #snapshot: { wire: WeakRef<EventLog>; end: number } | undefined;
  #generation = 0;

  constructor(clock: SessionClock, current: () => EventLog | null) {
    this.#clock = clock;
    this.#current = current;
  }

  exportTranscript(): TranscriptExport {
    const wire = this.#current();
    if (wire === null) return Object.freeze({ ok: false, reason: 'no port has been opened in this session' });
    try {
      return Object.freeze({ ok: true, jsonl: wire.toJsonl(), events: wire.count });
    } catch (error) {
      return Object.freeze({ ok: false, reason: describe(error) });
    }
  }

  interrupt(): void {
    this.#generation++;
  }

  async read(report?: 'count' | number): Promise<Result> {
    const wire = this.#current();
    if (!wire) return unavailable('no port has been opened in this session');
    try {
      const count = wire.count;
      if (report === 'count') {
        this.#snapshot = { wire: new WeakRef(wire), end: count };
        return { ok: true, cursor: ++this.#cursor, events: count, jsonl: '' };
      }
      if (report !== undefined && (report !== this.#cursor || this.#snapshot?.wire.deref() !== wire)) {
        return unavailable('The transcript is no longer available.');
      }
      const end = report === undefined ? count : this.#snapshot!.end;
      const start = report === undefined ? 0 : Math.max(0, end - 200);
      return await this.#encode(wire, start, end);
    } catch (error) {
      return unavailable(error instanceof EventLogTruncatedError ? error.message : 'Transcript export failed.');
    }
  }

  async #encode(wire: EventLog, start: number, end: number): Promise<Result> {
    const generation = this.#generation;
    const parts = wire.parts(start, end);
    let jsonl = '';
    for (;;) {
      if (generation !== this.#generation) return unavailable('Saving stopped because of Pause or Stop. Save again.');
      if (this.#current() !== wire) return unavailable('The transcript is no longer available.');
      const until = this.#clock.now() + 5;
      for (let i = 0; i < 256; i++) {
        const part = parts.next();
        if (part.done) return { ok: true, jsonl, events: end - start };
        jsonl += part.value;
        if (this.#clock.now() >= until) break;
      }
      await new Promise<void>(resolve => {
        if (this.#clock.postTask) this.#clock.postTask(resolve);
        else this.#clock.setTimeout(resolve, 0);
      });
    }
  }
}
