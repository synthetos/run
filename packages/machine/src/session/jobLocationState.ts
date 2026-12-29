export interface JobLocationState {
  /** Last execution report during this run, before the stop sequence starts. */
  readonly reportedLine?: number | null;
  /** Frozen source location at an early end, null when no execution was reported. */
  readonly stoppedAt?: { readonly n: number; readonly line: number } | null;
}
