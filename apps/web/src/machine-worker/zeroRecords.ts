/**
 * The saved work zeros that are still to be set again after a restart or a position in doubt, per board id, in the
 * device-safety store: a reload of the page forgets nothing (SAFETY §3, H19, H72). With them the zeros that were set
 * while their axis was homed, which homing brings back.
 *
 * Nothing is kept for a board without an id. Never awaited on the stop path. A write that fails still counts on this
 * page: the session holds the zeros itself.
 */
import { zeroRecord, type SessionState, type ZeroRecord } from '@synthetos/machine';
import { safetyTransaction } from './bootloaderMark.ts';

const PREFIX = 'openZeros#';
const transaction = safetyTransaction();

const filled = (part: object): boolean => Object.keys(part).length > 0;

function valid(record: unknown): record is ZeroRecord {
  const { zeros, switchZeros } = (record ?? {}) as Partial<Record<keyof ZeroRecord, unknown>>;
  return [zeros, switchZeros].every((part) => typeof part === 'object' && part !== null);
}

export class ZeroRecords {
  readonly #memory: Map<string, ZeroRecord> | undefined;
  /** What the store holds or will hold, as text, by board. */
  readonly #known = new Map<string, string>();
  #writes = Promise.resolve();

  constructor(memory?: Map<string, ZeroRecord>) {
    // Node session fixtures have no browser database.
    this.#memory = memory ?? (typeof self === 'undefined' && typeof indexedDB === 'undefined' ? new Map() : undefined);
  }

  /** The records to hand to Connect. Rejects when the store cannot be read, like the homing records. */
  async load(): Promise<ReadonlyMap<string, ZeroRecord>> {
    await this.#writes;
    const records = this.#memory ? new Map(this.#memory) : await transaction<Map<string, ZeroRecord>>('readonly', (store, done) => {
      const read = store.getAll(IDBKeyRange.bound(PREFIX, 'openZeros$'));
      read.onsuccess = () => done(new Map(read.result));
    });
    for (const [id, record] of records) {
      if (!valid(record)) throw new Error('Run could not read the board safety record.');
      this.#known.set(id, JSON.stringify(record));
    }
    return records;
  }

  observe(s: SessionState): void {
    const { id } = s.positionCount;
    if (!id?.trim()) return;
    const record = zeroRecord(s.positionCount);
    const keep = filled(record.zeros) || filled(record.switchZeros);
    const text = keep ? JSON.stringify(record) : undefined;
    if (text === this.#known.get(id)) return;
    if (text === undefined) this.#known.delete(id);
    else this.#known.set(id, text);
    this.#writes = this.#writes.then(() => this.#save(id, keep ? record : undefined)).catch(() => undefined);
  }

  async #save(id: string, record: ZeroRecord | undefined): Promise<void> {
    if (this.#memory) {
      if (record) this.#memory.set(id, record);
      else this.#memory.delete(id);
      return;
    }
    await transaction<void>('readwrite', (store, done) => {
      if (record) store.put([id, record], PREFIX + id);
      else store.delete(PREFIX + id);
      done(undefined);
    });
  }
}
