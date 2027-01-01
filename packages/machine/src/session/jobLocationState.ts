export interface JobLocationState {
  /** Last execution report during this run, before the stop sequence starts. */
  readonly reportedLine?: number | null;
  /**
   * The program stop (M0, M1) the machine came to rest at, as a sent line number. The board goes on reporting the last
   * move before it, so an earlier report does not take the job back behind the stop (bench 201, 2026-12-31).
   */
  readonly restedAt?: number | null;
  /** Frozen source location at an early end, null when no execution was reported. */
  readonly stoppedAt?: { readonly n: number; readonly line: number } | null;
  /** Polled reads in a row that show the board holding at a stop Run did not plan for (job/boardStop.ts). */
  readonly boardStop?: number;
}
