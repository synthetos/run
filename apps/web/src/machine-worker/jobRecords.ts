/**
 * Which boards have a job this browser started and never saw end (H71, P1-1). Written to the device-safety store
 * at Start, before the session hears of it (jobStart.ts), so a reload, a crash or a cut cable leaves it behind;
 * removed once the session is idle with nothing in the way. It holds no line number: it is no restart ticket.
 * Once the fault of that job was acknowledged it also says how the board rested (packages/machine restNote.ts).
 *
 * Kept per board id, independent of accounts and of `liveSession` (which a clean Disconnect clears). Never awaited on
 * the stop path. A write that fails still counts in this worker; after a reload `liveSession` alone then asks its
 * question, as before.
 */
import { restNote, type InterruptedJobs, type RestNote, type SessionClock, type SessionState } from '@synthetos/machine';
import { safetyTransaction } from './bootloaderMark.ts';

const PREFIX = 'interruptedJob#';
const transaction = safetyTransaction();

/** `at` of a note here is the computer's clock: the worker's own starts again with each page. */
type Stored = RestNote | true;

/** The job owns the board: past the last check that can end it with nothing sent, and not ended. */
function sending(s: SessionState): boolean {
  const job = s.job;
  return job !== null && job.startedAt !== null && job.endedAt === null && job.phase !== 'checking';
}

function settled(s: SessionState): boolean {
  return s.base.startsWith('IDLE_') && s.overlays.length === 0 && !s.live.interruptedJob;
}

/** Anything else is a record without a note: then only Home or Set position ends the question. */
function isNote(value: unknown): value is RestNote {
  const { up, at, mpo } = (value ?? {}) as Partial<Record<keyof RestNote, unknown>>;
  return Number.isFinite(up) && Number.isFinite(at) && typeof mpo === 'object' && mpo !== null;
}

export class JobRecords {
  readonly #memory: Map<string, Stored> | undefined;
  readonly #clock: Pick<SessionClock, 'now'>;
  readonly #wall: () => number;
  readonly #known = new Map<string, Stored>();
  #writes = Promise.resolve();
  #expected: string | null = null;

  constructor(memory?: Map<string, Stored>, clock: Pick<SessionClock, 'now'> = performance, wall: () => number = Date.now) {
    // Node session fixtures have no browser database.
    this.#memory = memory ?? (typeof self === 'undefined' && typeof indexedDB === 'undefined' ? new Map() : undefined);
    this.#clock = clock;
    this.#wall = wall;
  }

  /** The boards to hand to Connect. Rejects when the store cannot be read, like the homing records. */
  async load(): Promise<InterruptedJobs> {
    await this.#writes;
    const stored = this.#memory ? [...this.#memory] : await transaction<[string, unknown][]>('readonly', (store, done) => {
      const range = IDBKeyRange.bound(PREFIX, 'interruptedJob$');
      const keys = store.getAllKeys(range);
      const values = store.getAll(range);
      values.onsuccess = () => done(keys.result.map((key, n) => [String(key).slice(PREFIX.length), values.result[n]]));
    });
    // A record without a note wins: another tab can have started a job since, and a write can have failed.
    for (const [id, value] of stored) this.#known.set(id, isNote(value) && this.#known.get(id) !== true ? value : true);
    const behind = this.#wall() - this.#clock.now();
    return new Map([...this.#known].map(([id, value]) => [id, value === true ? null : { ...value, at: value.at - behind }]));
  }

  /** Start was pressed for this board. Resolves when the record is stored, or was refused. */
  expect(id: string): Promise<void> {
    this.#expected = id;
    this.#keep(id, true);
    return this.#writes;
  }

  /** The session has answered Start. A job that did not start leaves no record. */
  decided(s: SessionState, started: boolean): void {
    const id = this.#expected;
    this.#expected = null;
    if (id !== null && !started) this.#keep(id, undefined);
    this.observe(s);
  }

  observe(s: SessionState): void {
    if (!s.identity) return;
    const id = s.identity.id ?? '';
    // The board is still idle while Start waits for the store.
    if (id === this.#expected) return;
    const known = this.#known.get(id);
    if (sending(s)) {
      if (known !== true) this.#keep(id, true);
    } else if (known !== undefined && settled(s)) this.#keep(id, undefined);
    else if (known === true) this.#rest(id, restNote(s));
  }

  /** One note is enough: nothing that moves the machine goes by without ending the question. */
  #rest(id: string, note: RestNote | null): void {
    if (note !== null) this.#keep(id, { ...note, at: note.at + this.#wall() - this.#clock.now() });
  }

  #keep(id: string, value: Stored | undefined): void {
    if (value === undefined) this.#known.delete(id);
    else this.#known.set(id, value);
    this.#writes = this.#writes.then(() => this.#save(id, value)).catch(() => undefined);
  }

  async #save(id: string, value: Stored | undefined): Promise<void> {
    if (this.#memory) {
      if (value === undefined) this.#memory.delete(id);
      else this.#memory.set(id, value);
      return;
    }
    await transaction<void>('readwrite', (store, done) => {
      if (value === undefined) store.delete(PREFIX + id);
      else store.put(value, PREFIX + id);
      done(undefined);
    });
  }
}
