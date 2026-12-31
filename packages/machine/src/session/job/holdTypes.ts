import type { Expected } from '../readTypes.ts';
import type { LiftChance } from '../stopLift/types.ts';

export interface JobHold {
  /** This run's one lift after Stop job (stopLift/chance.ts); absent: this run has none and says nothing about it. */
  readonly lift?: LiftChance | undefined;
  /** When the current pause was asked for (Pause, or a refused line). */
  readonly pauseAt: number | null;
  readonly repeatOn?: { readonly entry: Expected; readonly epoch: number } | null;
}
