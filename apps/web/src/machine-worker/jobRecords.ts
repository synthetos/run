/**
 * Which boards have a job this browser started and never saw end (H71, P1-1). Written to the device-safety store
 * when a job is about to send, so a reload, a crash or a cut cable leaves it behind; removed once the session is
 * idle with nothing in the way. It holds no line number: it is no restart ticket.
 *
 * Kept per board id, independent of accounts and of `liveSession` (which a clean Disconnect clears). Never awaited on
 * the job or the stop path. A write that fails still counts in this worker; after a reload `liveSession` alone then
 * asks its question, as before.
 */
import type { SessionState } from '@synthetos/machine';
import { safetyTransaction } from './bootloaderMark.ts';

const PREFIX = 'interruptedJob#';
const transaction = safetyTransaction();

/** The job owns the board: past the last check that can end it with nothing sent, and not ended. */
function sending(s: SessionState): boolean {
  const job = s.job;
  return job !== null && job.startedAt !== null && job.endedAt === null && job.phase !== 'checking';
}

function settled(s: SessionState): boolean {
  return s.base.startsWith('IDLE_') && s.overlays.length === 0 && !s.live.interruptedJob;
}

export class JobRecords {
  readonly #memory: Set<string> | undefined;
  readonly #known = new Set<string>();
  #writes = Promise.resolve();

  constructor(memory?: Set<string>) {
    // Node session fixtures have no browser database.
    this.#memory = memory ?? (typeof self === 'undefined' && typeof indexedDB === 'undefined' ? new Set() : undefined);
  }

  /** The boards to hand to Connect. Rejects when the store cannot be read, like the homing records. */
  async load(): Promise<ReadonlySet<string>> {
    await this.#writes;
    const stored = this.#memory ? [...this.#memory] : await transaction<string[]>('readonly', (store, done) => {
      const read = store.getAllKeys(IDBKeyRange.bound(PREFIX, 'interruptedJob$'));
      read.onsuccess = () => done(read.result.map(key => String(key).slice(PREFIX.length)));
    });
    for (const id of stored) this.#known.add(id);
    return new Set(this.#known);
  }

  observe(s: SessionState): void {
    if (!s.identity) return;
    const id = s.identity.id ?? '';
    if (sending(s) === this.#known.has(id)) return;
    if (sending(s)) this.#known.add(id);
    else if (settled(s)) this.#known.delete(id);
    else return;
    const keep = this.#known.has(id);
    this.#writes = this.#writes.then(() => this.#save(id, keep)).catch(() => undefined);
  }

  async #save(id: string, keep: boolean): Promise<void> {
    if (this.#memory) {
      if (keep) this.#memory.add(id);
      else this.#memory.delete(id);
      return;
    }
    await transaction<void>('readwrite', (store, done) => {
      if (keep) store.put(true, PREFIX + id);
      else store.delete(PREFIX + id);
      done(undefined);
    });
  }
}
