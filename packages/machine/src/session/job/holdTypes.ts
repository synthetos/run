import type { Expected } from '../readTypes.ts';

export interface JobHold {
  /** When the current pause was asked for (Pause, or a refused line). */
  readonly pauseAt: number | null;
  readonly repeatOn?: { readonly entry: Expected; readonly epoch: number } | null;
}
