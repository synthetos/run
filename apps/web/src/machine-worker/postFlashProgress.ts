import { safetyTransaction } from './bootloaderMark.ts';
import type { PostFlashView } from './flashTypes.ts';

interface Progress {
  readonly fb: number | null;
  readonly verified: boolean;
  readonly restoreNeeded: boolean;
  readonly switchesChanged: boolean;
  readonly inputs: PostFlashView['inputs'];
}
interface Pending {
  readonly boardId: string;
  readonly backupId: string;
  readonly at: string;
  readonly sha256?: string;
  readonly progress?: Progress;
}
const transaction = safetyTransaction();

/** Only the worker records observations. Keep them inside the pre-flash record so
 * replacing that record, even with the same image, never reuses a switch test. */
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
        const attempt = JSON.stringify([pending.backupId, pending.at, pending.sha256]);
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
