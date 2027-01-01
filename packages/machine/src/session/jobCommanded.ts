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
const BOTH_OFF = /M0*(?:[29]|30)(?![\d.])/i;
const MIST = /M0*7(?![\d.])/i;
const FLOOD = /M0*8(?![\d.])/i;

interface Tx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

export function commanded(lines: readonly SentLine[]): { readonly spindle: boolean; readonly coolant: boolean } {
  return { spindle: lines.some((l) => SPINDLE.test(l.body)), coolant: lines.some((l) => COOLANT.test(l.body)) };
}

/**
 * Mist and flood are both decided: by `M9` or the end of the program, or each by its own word or the board's report that
 * it is off. `M7` turns on only mist and `M8` only flood, so one of them alone says nothing about the other (MW-8).
 */
function coolantDecided(lines: readonly SentLine[], { com, cof }: SessionState['live']): boolean {
  const has = (word: RegExp) => lines.some((l) => word.test(l.body));
  return has(BOTH_OFF) || ((has(MIST) || com === 0) && (has(FLOOD) || cof === 0) && commanded(lines).coolant);
}

/** The board has carried out the job's first `count` lines. */
export function noteCarriedOut(t: Tx, job: JobState, count: number): void {
  if (!t.s.offOwed?.length) return;
  const done = job.lines.slice(0, count);
  noteOffTaken(t, [...(commanded(done).spindle ? ['M5' as const] : []), ...(coolantDecided(done, t.s.live) ? ['M9' as const] : [])]);
}

/**
 * The workspace's `patchJob` for the reducer: when the board reports the line it is at, the lines before it are done.
 * Only in a move: with motion stopped the board prints the last line it has read, which may still wait (MW-7).
 */
export function patchReportedJob(t: JobTx, patch: Partial<JobState>): void {
  if (typeof patch.reportedLine === 'number' && t.s.live.vel) noteCarriedOut(t, t.s.job as JobState, patch.reportedLine - 1);
  patchJob(t, patch);
}
