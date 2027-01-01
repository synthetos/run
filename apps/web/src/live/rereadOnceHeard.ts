import type { WorkerStatus } from '../machine-worker/rpc.ts';
import type { ApplyState, ApplyStep } from './settingsApply.ts';

/**
 * The settings are read again after a run that tried a write: one that stopped halfway has changed the board too, and
 * the rest is planned from what the board holds now. Both pages ask for that read here.
 *
 * A board that left a line unanswered (STALE) may have reset and be in the start window of its boot program, where
 * nothing may be sent. So the read waits for the next line from the board. If that line says it restarted (FAULT),
 * only a new connection helps, and that reads everything by itself.
 */
export class RereadOnceHeard {
  readonly #read: (steps: readonly ApplyStep[]) => void;
  #due: readonly ApplyStep[] | null = null;
  #epoch: number | null = null;
  #overlays: readonly string[] = [];

  constructor(read: (steps: readonly ApplyStep[]) => void) { this.#read = read; }

  /** A settings run is over. One that tried no write changed nothing. */
  ended(result: ApplyState): void {
    if (result.kind !== 'done' && result.kind !== 'failed') return;
    if (result.steps.some(({ status }) => status !== 'pending' && status !== 'notRun')) this.want(result.steps);
  }

  /** Read now, or as soon as the board has been heard again. */
  want(steps: readonly ApplyStep[] = []): void {
    if (steps.length > 0 || this.#due === null) this.#due = steps;
    this.#readIfHeard();
  }

  /** Feed every snapshot from the worker, after the reader has had it. */
  onSnapshot({ epoch, base, overlays }: Pick<WorkerStatus['session'], 'epoch' | 'base' | 'overlays'>): void {
    if (epoch !== this.#epoch || base === 'NOT_CONNECTED' || overlays.includes('LOST')) this.#due = null;
    this.#epoch = epoch;
    this.#overlays = overlays;
    this.#readIfHeard();
  }

  #readIfHeard(): void {
    const due = this.#due;
    if (due === null || this.#overlays.includes('STALE')) return;
    this.#due = null;
    if (!this.#overlays.includes('FAULT')) this.#read(due);
  }
}
