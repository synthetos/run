import { signal } from '@preact/signals';
import { TYPED_WORDS } from '@synthetos/safety';

type Sentinel = Pick<WakeLockSentinel, 'released' | 'release' | 'addEventListener'>;
export const WAKE_REFUSAL = 'Could not keep the screen awake. Try Start again.';

// C21 has no eligible user until Run has an expert mode.
export function expertOverride(expert: boolean, typed: string): boolean {
  return expert && typed === TYPED_WORDS.noWakeLock;
}

export class ScreenLock {
  readonly status = signal<'ON' | 'OFF' | null>(null);
  readonly #request: () => Promise<Sentinel>;
  #lock: Sentinel | null = null;
  #generation = 0;
  #running = false;
  #review = false;
  #pending: Promise<void> | null = null;

  constructor(request: () => Promise<Sentinel>) { this.#request = request; }

  held(): boolean { return this.#lock?.released === false; }

  /** The request that has no answer yet. Start waits for it; whether the lock is held is asked again after. */
  get requesting(): Promise<void> | null { return this.#pending; }

  arm(): Promise<void> {
    this.#review = true;
    if (this.held()) return Promise.resolve();
    if (this.#pending) return this.#pending;
    const request = this.#acquire().finally(() => { if (this.#pending === request) this.#pending = null; });
    this.#pending = request;
    return request;
  }

  async #acquire(): Promise<void> {
    this.status.value = 'OFF';
    const generation = this.#generation;
    try {
      const lock = await this.#request();
      if (generation !== this.#generation) {
        await lock.release();
        return;
      }
      if (lock.released) return;
      this.#lock = lock;
      lock.addEventListener('release', () => {
        if (lock !== this.#lock) return;
        this.#lock = null;
        this.status.value = 'OFF';
      }, { once: true });
      this.status.value = 'ON';
    } catch {
      // The same refusal applies to unsupported browsers and denied requests.
    }
  }

  visible(): Promise<void> | undefined {
    return this.status.value === null ? undefined : this.arm();
  }

  running(active: boolean): void {
    this.#running = active;
    if (!active) this.disarm();
  }

  refused(): void {
    this.#running = false;
    if (!this.#review) this.disarm();
  }

  observe(phase: string | undefined, overlays: readonly string[]): void {
    if (!phase || ['done', 'failed', 'stopped'].includes(phase) || overlays.some(o => o === 'FAULT' || o === 'LOST')) {
      this.running(false);
    }
  }

  disarm(): void {
    this.#review = false;
    if (this.#running) return;
    this.#generation++;
    this.#pending = null;
    const old = this.#lock;
    this.#lock = null;
    this.status.value = null;
    void old?.release().catch(() => {});
  }
}

export const screenLock = new ScreenLock(() => navigator.wakeLock.request('screen'));

export function canStartAwake(): boolean {
  return screenLock.held() || expertOverride(false, '');
}
