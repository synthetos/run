/** The shared machine lock survives the firmware handoff; it sends no controller commands. */
import type { SessionSnapshot } from '@synthetos/machine';
import { machineLockName, type LockManagerLike } from './stopChannel.ts';
import { ownerLockName } from './ownerLock.ts';
export interface LockSession {
  readonly snapshot: SessionSnapshot;
  subscribe(listener: () => void): unknown;
}
export interface MachineLockOptions {
  readonly session: LockSession;
  readonly locks: LockManagerLike | null;
  readonly instance: string;
  readonly onLock?: (state: LockState) => void;
  readonly flashing?: () => { readonly boardId: string | null } | null;
  /** The tab token: when set, the owner lock wraps every machine lock (ownerLock.ts). */
  readonly owner?: string | null;
}
export type LockState =
  | { readonly kind: 'none' }
  | { readonly kind: 'requesting'; readonly name: string }
  | { readonly kind: 'held'; readonly name: string }
  | { readonly kind: 'contended'; readonly name: string }
  | { readonly kind: 'unavailable'; readonly name: string };

export class MachineLock {
  readonly #session: LockSession;
  readonly #locks: LockManagerLike | null;
  readonly #instance: string;
  readonly #flashing: () => { readonly boardId: string | null } | null;
  readonly #owner: string | null;
  readonly #onLock: MachineLockOptions['onLock'];
  #change(state: LockState): void {
    this.#lock = state;
    this.#onLock?.(state);
  }
  #lock: LockState = { kind: 'none' };
  /** Ends the current lock request's hold (resolves the promise the lock callback returned). */
  #release: (() => void) | null = null;
  /** Bumped on every lock change, so a late grant for an old name is let go at once. */
  #generation = 0;
  #waiting: AbortController | null = null;

  constructor(options: MachineLockOptions) {
    this.#onLock = options.onLock;
    this.#session = options.session;
    this.#locks = options.locks;
    this.#instance = options.instance;
    this.#flashing = options.flashing ?? (() => null);
    this.#owner = options.owner ?? null;
    this.#session.subscribe(() => this.#syncLock());
    this.#syncLock();
  }

  get lock(): LockState {
    return this.#lock;
  }

  /** The lock name this worker answers for, or null without an open port. */
  get machine(): string | null {
    return this.#lock.kind === 'none' ? null : this.#lock.name;
  }

  /** Re-decide the lock (the flash service calls it when an update starts or ends). */
  sync(): void {
    this.#syncLock();
  }

  #syncLock(): void {
    const snapshot = this.#session.snapshot;
    const flashing = this.#flashing();
    const wanted = snapshot.port !== null ? machineLockName(snapshot.identity?.id, this.#instance) : flashing !== null ? machineLockName(flashing.boardId ?? undefined, this.#instance) : null;
    const current = this.machine;
    if (wanted === current) return;
    this.#let();
    if (wanted === null) {
      this.#change({ kind: 'none' });
      return;
    }
    this.#take(wanted, current === machineLockName(undefined, this.#instance));
  }

  #let(): void {
    this.#generation += 1;
    this.#waiting?.abort();
    this.#waiting = null;
    const release = this.#release;
    this.#release = null;
    release?.();
  }

  // A duplicate ID ends identification too. Keep the token visible without claiming a board.
  #markObserver(locks: LockManagerLike, owner: string, generation: number): void {
    void locks.request('synthetos-observer:' + owner, { ifAvailable: true }, held =>
      held && generation === this.#generation && this.#lock.kind === 'contended' ? new Promise<void>(resolve => { this.#release = resolve; }) : Promise.resolve(),
    ).catch(() => undefined);
  }

  #take(name: string, renamed: boolean): void {
    const locks = this.#locks;
    if (locks === null) {
      this.#change({ kind: 'unavailable', name });
      return;
    }
    const generation = this.#generation;
    this.#change({ kind: 'requesting', name });
    const granted = (lock: unknown): Promise<void> => {
      if (generation !== this.#generation) return Promise.resolve();
      if (lock === null) {
        if (this.#waiting) return Promise.resolve();
        this.#change({ kind: 'contended', name });
        if (owner && renamed) this.#markObserver(locks, owner, generation);
        // Remain contended until the browser grants the lock. Closing or renaming cancels the waiter.
        this.#waiting = new AbortController();
        return locks.request(name, { ifAvailable: false, signal: this.#waiting.signal }, granted);
      }
      this.#waiting = null;
      this.#release?.();
      this.#change({ kind: 'held', name });
      return new Promise<void>((resolve) => {
        this.#release = resolve;
      });
    };
    const machine = (): Promise<void> => locks.request(name, { ifAvailable: true }, granted);
    const owner = this.#owner;
    // The owner lock is held for as long as the machine request runs: taken first, let go after.
    const request = owner === null ? machine() : locks.request(ownerLockName(owner, name), { ifAvailable: true }, (held) => (held === null ? granted(null) : machine()));
    request.catch(() => {
      if (generation === this.#generation) this.#change({ kind: 'unavailable', name });
    });
  }
}
