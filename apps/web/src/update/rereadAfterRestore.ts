import type { ApplyState, ApplyStep } from '../live/settingsApply.ts';

/**
 * The settings are read again after a restore that tried a write: one that stopped halfway has changed the board too,
 * and the rest is planned from what the board holds now.
 *
 * A board that left a line unanswered (STALE) may have reset and be in the start window of its boot program, where
 * nothing may be sent. So the read waits for the next line from the board. If that line says it restarted (FAULT),
 * only a new connection helps, and that reads everything by itself.
 */
export class RereadAfterRestore {
  readonly #read: (steps: readonly ApplyStep[]) => void;
  #due: readonly ApplyStep[] | null = null;

  constructor(read: (steps: readonly ApplyStep[]) => void) { this.#read = read; }

  /** Another restore begins, or the connection is gone. */
  drop(): void { this.#due = null; }

  ended(result: ApplyState, overlays: readonly string[]): void {
    if (result.kind !== 'done' && result.kind !== 'failed') return;
    if (!result.steps.some(({ status }) => status !== 'pending' && status !== 'notRun')) return;
    this.#due = result.steps;
    this.onOverlays(overlays);
  }

  /** Feed the overlays of every snapshot. */
  onOverlays(overlays: readonly string[]): void {
    const due = this.#due;
    if (due === null || overlays.includes('STALE')) return;
    this.#due = null;
    if (!overlays.includes('FAULT')) this.#read(due);
  }
}
