import type { PendingRestore } from '../firmware/backupRecords.ts';
import { recordedSource, sameTokens } from './restoreSource.ts';
import { safetyTransaction } from './bootloaderMark.ts';

export interface Progress {
  readonly exceptions?: import('./switchDisable.ts').Exceptions;
  readonly fb: number | null;
  readonly verified: boolean;
  readonly restoreNeeded: boolean;
  readonly switchesChanged: boolean;
}
interface Pending extends PendingRestore {
  readonly progress?: Progress;
}
function attemptId(p: Pending): string {
  return JSON.stringify([p.backupId, p.at, p.sha256, p.sourceFb, p.unit, p.baseline]);
}
const transaction = safetyTransaction();

/** The board's pending record retains obligations only. Switch observations
 * belong exclusively to the worker performing the current check (H82). */
export class PostFlashProgress {
  #attempt: string | undefined;
  readonly #board: string;
  readonly #memory: boolean;
  #local: Progress | undefined;

  constructor(board: string, simulated: boolean) {
    this.#board = board;
    // The Node simulator has no browser storage. Browser fakes use the real transactions.
    this.#memory = simulated && typeof indexedDB === 'undefined';
  }

  async source(baseline: PendingRestore['baseline'], simulatedFb?: number | null): Promise<number | null> {
    if (this.#memory) return simulatedFb ?? null;
    const pending = await transaction<Pending | undefined>('readonly', (store, done) => {
      const read = store.get('flashRestorePending/' + this.#board);
      read.onsuccess = () => done(read.result as Pending | undefined);
    });
    if (!pending || pending.boardId !== this.#board || !sameTokens(pending.baseline, baseline)) throw new Error('Backup mismatch');
    this.#attempt ??= attemptId(pending);
    return recordedSource(pending);
  }

  async update(change: (previous: Progress | undefined, sha?: string) => Progress | null): Promise<void> {
    if (this.#memory) {
      this.#local = change(this.#local) ?? undefined;
      return;
    }
    const key = `flashRestorePending/${this.#board}`;
    await transaction<void>('readwrite', (store, done) => {
      const read = store.get(key);
      read.onsuccess = () => {
        const pending = read.result as Pending | undefined;
        if (pending?.boardId !== this.#board) { store.transaction.abort(); return; }
        const attempt = attemptId(pending);
        this.#attempt ??= attempt;
        if (this.#attempt !== attempt) { store.transaction.abort(); return; }
        const progress = change(pending.progress, pending.sha256);
        if (progress === null) store.delete(key);
        else store.put({ ...pending, progress }, key);
        done(undefined);
      };
    });
  }
}
