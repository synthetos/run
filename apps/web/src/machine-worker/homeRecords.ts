import { refusal, type MachineReply } from './rpc.ts';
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
  #recovery: SessionState['notices']['recoveredSearch'];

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

  #pending = false;

  async dispatch({ current, guard }: { current: () => SessionState; guard: { readonly stops: number } }, axes: Axes, locked: () => MachineReply | null,
    send: () => MachineReply | Promise<MachineReply> | null): Promise<MachineReply> {
    const stopCount = guard.stops;
    const blocked = locked();
    if (blocked) return blocked;
    if (this.#pending) return refusal('motion', 'denied', 'Another move is still running.');
    this.#pending = true;
    const changed = refusal('motion', 'denied', 'The connection changed.');
    try {
      if (!await this.prepare(current, axes)) return changed;
    } catch {
      return refusal('motion', 'denied', 'Run could not save the board safety record.');
    } finally {
      this.#pending = false;
    }
    if (guard.stops !== stopCount) return refusal('motion', 'denied', 'The request was not decided.');
    return locked() ?? send() ?? changed;
  }

  // Persist before the worker can dispatch G28.2. The normal session gates
  // still run afterwards. Never resume a delayed Home across a stop or reconnect.
  async prepare(current: () => SessionState, axes: Axes): Promise<boolean> {
    const before = current();
    if (!before.identity || before.motion || !valid(axes)) return false;
    if (before.live.interruptedHome?.some(a => !axes.includes(a))) return false;
    const write = this.#writes.then(() => this.#save(before.identity?.id ?? '', axes));
    this.#writes = write.catch(() => { this.#failed = true; });
    await write;
    const after = current();
    return after.epoch === before.epoch && after.identity === before.identity &&
      after.sent.realtime === before.sent.realtime && after.base === before.base;
  }

  observe(s: SessionState): void {
    if (!s.identity) { this.#seen = undefined; return; }
    const id = s.identity.id ?? '';
    // A failed search or lost connection must never remove that record.
    const axes = s.live.interruptedHome ?? (s.motion?.op === 'home' ? s.motion.axes : undefined);
    const previous = this.#seen;
    if (axes === previous) return;
    if (axes) {
      this.#prior = s.notices.position;
      this.#recovery = s.notices.recoveredSearch;
    }
    this.#seen = axes;
    const restored = s.notices.recoveredSearch && this.#recovery !== s.notices.recoveredSearch;
    if (axes || (!restored && (!s.notices.position || this.#prior === s.notices.position))) return;
    this.#writes = this.#writes.then(() => this.#save(id, axes))
      .catch(() => { this.#failed = true; });
  }
}
