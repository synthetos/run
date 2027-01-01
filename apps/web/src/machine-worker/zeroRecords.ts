/**
 * The saved work zeros that are still to be set again after a restart or a position in doubt, per board id, in the
 * device-safety store: a reload of the page forgets nothing (SAFETY §3, H19, H72). With them the zeros that were set
 * while their axis was homed, which homing brings back, and the last look at the board's running time: whether it
 * restarted while no page was connected.
 *
 * Every tab reads the records again at each Connect. So a tab writes only what changed in its own session, never what
 * it still remembers from before another tab had the board.
 *
 * Nothing is kept for a board without an id. Never awaited on the stop path. What a failed write should have kept
 * stays on this page and is put together with the store's record at the next Connect.
 */
import { mergedRecords, zeroRecord, type RunningTime, type SessionClock, type SessionState, type ZeroRecord } from '@synthetos/machine';
import { safetyTransaction } from './bootloaderMark.ts';

const PREFIX = 'workZeros#';
const transaction = safetyTransaction();
/** The board started when it started: a later look adds little, so at rest one is written only this often. */
const LOOK_EVERY_MS = 60_000;

/** What this page last handed to the store for a board: the zeros as text, and the look by the session's clock. */
interface Sent { readonly text: string; readonly look: RunningTime | undefined; readonly epoch: number }

const isObject = (part: unknown): boolean => typeof part === 'object' && part !== null;

function valid(record: unknown): record is ZeroRecord {
  // Older records have neither the zeros under a G92 (`shifted`) nor the inhibited axes.
  const { zeros, switchZeros, shifted: under = {}, frame, inhibited = [], look } = (record ?? {}) as Partial<Record<keyof ZeroRecord, unknown>>;
  const { up, at } = (look ?? { up: 0, at: 0 }) as Partial<Record<keyof RunningTime, unknown>>;
  return [zeros, switchZeros, under].every(isObject) && [frame, inhibited].every(Array.isArray) && Number.isFinite(up) && Number.isFinite(at);
}

/** A later look is due: the first of a connection, the last one, and now and then at rest. */
function due(s: SessionState, look: RunningTime | undefined, sent: Sent): boolean {
  if (look === undefined || look.at === sent.look?.at) return false;
  if (sent.look === undefined || sent.epoch !== s.epoch || s.overlays.includes('LOST')) return true;
  return look.at - sent.look.at >= LOOK_EVERY_MS && (s.base.startsWith('IDLE_') || s.base === 'CONNECTED_UNKNOWN');
}

export class ZeroRecords {
  readonly #memory: Map<string, ZeroRecord> | undefined;
  readonly #clock: Pick<SessionClock, 'now'>;
  readonly #wall: () => number;
  readonly #sent = new Map<string, Sent>();
  /** The records whose last write failed, with the look by the computer's clock. */
  readonly #unsaved = new Map<string, ZeroRecord>();
  #writes = Promise.resolve();

  constructor(memory?: Map<string, ZeroRecord>, clock: Pick<SessionClock, 'now'> = performance, wall: () => number = Date.now) {
    // Node session fixtures have no browser database.
    this.#memory = memory ?? (typeof self === 'undefined' && typeof indexedDB === 'undefined' ? new Map() : undefined);
    this.#clock = clock;
    this.#wall = wall;
  }

  /** The records to hand to Connect. Rejects when the store cannot be read, like the homing records. */
  async load(): Promise<ReadonlyMap<string, ZeroRecord>> {
    await this.#writes;
    const records = this.#memory ? new Map(this.#memory) : await transaction<Map<string, ZeroRecord>>('readonly', (store, done) => {
      const read = store.getAll(IDBKeyRange.bound(PREFIX, 'workZeros$'));
      read.onsuccess = () => done(new Map(read.result));
    });
    for (const record of records.values()) if (!valid(record)) throw new Error('Run could not read the board safety record.');
    for (const [id, own] of this.#unsaved) {
      const stored = records.get(id);
      records.set(id, stored ? mergedRecords(own, stored) : own);
    }
    return new Map([...records].map(([id, record]) => [id, shifted(record, -this.#behind())]));
  }

  observe(s: SessionState): void {
    const { id } = s.positionCount;
    if (!id?.trim()) return;
    const { look, ...kept } = zeroRecord(s.positionCount);
    const text = JSON.stringify(kept);
    const sent = this.#sent.get(id);
    if (sent?.text === text && !due(s, look, sent)) return;
    this.#sent.set(id, { text, look, epoch: s.epoch });
    const record = shifted({ ...kept, look }, this.#behind());
    this.#writes = this.#writes.then(() => this.#save(id, record)).then(() => { this.#unsaved.delete(id); }, () => { this.#unsaved.set(id, record); });
  }

  /** The session's clock starts again with each page: a look is stored by the computer's clock. */
  #behind(): number {
    return this.#wall() - this.#clock.now();
  }

  async #save(id: string, record: ZeroRecord): Promise<void> {
    if (this.#memory) {
      this.#memory.set(id, record);
      return;
    }
    await transaction<void>('readwrite', (store, done) => {
      store.put([id, record], PREFIX + id);
      done(undefined);
    });
  }
}

const shifted = ({ look, ...record }: ZeroRecord, by: number): ZeroRecord => (look ? { ...record, look: { up: look.up, at: look.at + by } } : record);
