import type { WorkerStatus } from '../machine-worker/rpc.ts';

type SessionSnapshot = WorkerStatus['session'];
type ReadValue = SessionSnapshot['values'][string];

interface Timer {
  readonly setTimeout: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

/** Each reader owns its snapshot and pending answers. */
export class ReadAnswers {
  snapshot: SessionSnapshot | null = null;
  readonly #waiters = new Set<() => void>();
  readonly #timeout: number;

  constructor(timeout: number) {
    this.#timeout = timeout;
  }

  onSnapshot(s: SessionSnapshot): void {
    this.snapshot = s;
    for (const w of [...this.#waiters]) w();
  }

  /** Wait for a new value, a changed connection or the caller's timeout. */
  wait(token: string, before: ReadValue | undefined, epoch: number, deps: Timer): Promise<ReadValue | 'timeout' | 'link'> {
    return new Promise((resolve) => {
      let timer: unknown = null;
      const check = (): void => {
        const s = this.snapshot;
        let result: ReadValue | 'link' | null = null;
        if (s === null || s.epoch !== epoch || s.base === 'NOT_CONNECTED' || s.overlays.includes('LOST')) result = 'link';
        else {
          const v = s.values[token];
          if (v !== undefined && (before === undefined || v.at !== before.at)) result = v;
        }
        if (result === null) return;
        this.#waiters.delete(check);
        deps.clearTimeout(timer);
        resolve(result);
      };
      timer = deps.setTimeout(() => {
        this.#waiters.delete(check);
        resolve('timeout');
      }, this.#timeout);
      this.#waiters.add(check);
      // The answer may already be in the last snapshot (it can arrive before the read's reply).
      check();
    });
  }
}
