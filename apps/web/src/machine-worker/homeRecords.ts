import type { JogAxis, SessionState } from '@synthetos/machine';
import { safetyTransaction } from './bootloaderMark.ts';

const PREFIX = 'interruptedHome#';
const transaction = safetyTransaction();
type Axes = readonly JogAxis[];

function valid(value: unknown): value is Axes {
  return Array.isArray(value) && value.length > 0 && value.length <= 4 && value.every(a => ['x', 'y', 'z', 'a'].includes(a));
}

// Device state, independent of accounts and of liveSession (which a clean
// Disconnect clears). Never await storage on the Stop path.
export class HomeRecords {
  readonly #memory: Map<string, Axes> | undefined;
  #writes = Promise.resolve();
  #seen: Axes | undefined;
  #failed = false;
  #prior: SessionState['notices']['position'];

  constructor(memory?: Map<string, Axes>) {
    // Node session fixtures have no browser database. Worker storage errors
    // propagate to the existing safety-record refusal on Connect.
    this.#memory = memory ?? (typeof self === 'undefined' && typeof indexedDB === 'undefined' ? new Map() : undefined);
  }

  async load(): Promise<Map<string, Axes>> {
    await this.#writes;
    if (this.#failed) throw new Error('Run could not read the board safety record.');
    const records = this.#memory ? new Map(this.#memory) : await transaction<Map<string, Axes>>('readonly', (s, done) => {
      const read = s.getAll(IDBKeyRange.bound(PREFIX, 'interruptedHome$'));
      read.onsuccess = () => done(new Map(read.result));
    });
    for (const axes of records.values()) if (!valid(axes)) throw new Error('Run could not read the board safety record.');
    return records;
  }

  async #save(id: string, axes: Axes | undefined): Promise<void> {
    if (this.#memory) {
      if (axes) this.#memory.set(id, axes);
      else this.#memory.delete(id);
      return;
    }
    await transaction<void>('readwrite', (store, done) => {
      if (axes) store.put([id, axes], PREFIX + id);
      else store.delete(PREFIX + id);
      done(undefined);
    });
  }

  observe(s: SessionState): void {
    if (!s.identity) { this.#seen = undefined; return; }
    const id = s.identity.id ?? '';
    // Write at search start, before a tab can disappear during the abort.
    // A failed search or lost connection must never remove that record.
    const axes = s.live.interruptedHome ?? (s.motion?.op === 'home' ? s.motion.axes : undefined);
    const previous = this.#seen;
    if (axes === previous) return;
    if (axes) this.#prior = s.notices.position;
    this.#seen = axes;
    if (!axes && (!s.notices.position || this.#prior === s.notices.position)) return;
    this.#writes = this.#writes.then(() => this.#save(id, axes))
      .catch(() => { this.#failed = true; });
  }
}
