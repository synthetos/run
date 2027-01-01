/**
 * What a job's own lines have commanded of the spindle and the coolant. An `M5` or `M9` of Run's that was lost before the
 * job (outputsDropped.ts) is settled only by a line for that output, once the board has carried it out: another job line
 * says nothing about it (MW-6). `M2` and `M30` turn both off.
 */
import type { SentLine } from '@synthetos/safety';
import { patchJob, type JobTx } from './jobState.ts';
import { noteOffTaken } from './outputsDropped.ts';
import type { JobState, SessionState } from './types.ts';

// Comments and line numbers are already removed from a sent line's body.
const SPINDLE = /M0*(?:[2345]|30)(?![\d.])/i;
const COOLANT = /M0*(?:[2789]|30)(?![\d.])/i;

interface Tx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

export function commanded(lines: readonly SentLine[]): { readonly spindle: boolean; readonly coolant: boolean } {
  return { spindle: lines.some((l) => SPINDLE.test(l.body)), coolant: lines.some((l) => COOLANT.test(l.body)) };
}

/** The board has carried out the job's first `count` lines. Those before the last reported one were looked at already. */
export function noteCarriedOut(t: Tx, job: JobState, count: number): void {
  if (!t.s.offOwed?.length) return;
  const { spindle, coolant } = commanded(job.lines.slice(Math.max((job.reportedLine ?? 1) - 1, 0), count));
  noteOffTaken(t, [...(spindle ? ['M5' as const] : []), ...(coolant ? ['M9' as const] : [])]);
}

/** The workspace's `patchJob` for the reducer: when the board reports the line it is at, the lines before it are done. */
export function patchReportedJob(t: JobTx, patch: Partial<JobState>): void {
  if (typeof patch.reportedLine === 'number') noteCarriedOut(t, t.s.job as JobState, patch.reportedLine - 1);
  patchJob(t, patch);
}
