export interface JobLocationState {
  /** Last execution report during this run, before the stop sequence starts. */
  readonly reportedLine?: number | null;
  /** Frozen source location at an early end, null when no execution was reported. */
  readonly stoppedAt?: { readonly n: number; readonly line: number } | null;
  /** Polled reads in a row that show the board holding at a stop Run did not plan for (job/boardStop.ts). */
  readonly boardStop?: number;
}
