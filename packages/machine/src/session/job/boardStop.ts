/**
 * The board holds at a program stop Run did not plan for: an M1 with the board's optional stop turned on after the
 * check, or an M0 Run streamed past after a Pause. The board waits there for `~`, so the job is at a program stop
 * and must be shown as one: left alone it would read "Job running" for ever, with the spindle on and no Resume.
 */
import { mapStat } from '@synthetos/protocol';
import { patchJob } from '../jobState.ts';
import { MOTION_LIMITS, requestPoll } from '../motion.ts';
import type { JobState, PolledValues, SessionState } from '../types.ts';
import { type JobLayerTx } from './contract.ts';
import { JOB_LIMITS } from './limits.ts';
import { stopReached } from './outputs.ts';
import { sendJobFlag } from './runtime.ts';
import { dialect, job } from './shared.ts';

/** A program stop word in a sent line (comments are already removed): M0, M1 or M60. */
const STOP_WORD = /M0*(?:0|1|60)(?![\d.])/i;

/** Stat 3 with a hold is a program stop; a finished cycle reads stat 3 with hold 0 (resting.ts), a paused move stat 6. */
const atProgramStop = (s: SessionState, p: PolledValues): boolean => mapStat(dialect(s), p.stat) === 'programStop' && p.hold !== 0 && p.vel === 0;

function holdsAtStop(s: SessionState, p: PolledValues): boolean {
  if (!atProgramStop(s, p)) return false;
  const j = job(s);
  // The stop Run waits for: everything sent is answered and the planner is empty (polls.ts confirms it).
  return !(j.stop?.kind === 'barrier' && j.acked >= j.next && p.qr === dialect(s).limits.plannerBlocks);
}

/** The stop the board is at: the first stop word from the line it last reported, else that line. */
function stopIndex(j: JobState): number {
  const from = Math.min(Math.max((j.reportedLine ?? 1) - 1, 0), j.next - 1);
  // Until a line behind it is reported, the last one reported is the stop the job has already left (`restedAt`).
  for (let i = Math.max(from, j.restedAt ?? 0); i < j.next; i++) if (STOP_WORD.test((j.lines[i] as JobState['lines'][number]).body)) return i;
  return from;
}

/** The phases in which Run streams or waits for the board to finish: no stop is shown yet. */
const STREAMING: ReadonlySet<JobState['phase']> = new Set(['running', 'draining', 'ending']);

/** One poll of a job. True when it streams and the board holds at such a stop: this poll is dealt with. */
export function boardStopPoll(t: JobLayerTx, p: PolledValues, at: number): boolean {
  const j = job(t.s);
  if (!STREAMING.has(j.phase)) return false;
  if (!holdsAtStop(t.s, p)) {
    if ((j.boardStop ?? 0) > 0) patchJob(t, { boardStop: 0 });
    return false;
  }
  const seen = (j.boardStop ?? 0) + 1;
  if (seen < MOTION_LIMITS.confirmations) {
    patchJob(t, { boardStop: seen, confirmed: 0 });
    requestPoll(t);
    t.arm('job', JOB_LIMITS.drainPollMs);
    return true;
  }
  stopAtBoard(t, at);
  return true;
}

function stopAtBoard(t: JobLayerTx, at: number): void {
  sendJobFlag(t, 0);
  const stop = { kind: 'barrier' as const, index: stopIndex(job(t.s)) };
  patchJob(t, { boardStop: 0, confirmed: 0, stop });
  stopReached(t, at, stop);
}

/** A Pause is complete, and the board stands at a program stop: the next `~` goes past it, so the job is there, not paused. */
export function pausedAtProgramStop(t: JobLayerTx, p: PolledValues, at: number): boolean {
  if (job(t.s).phase !== 'pausing' || !atProgramStop(t.s, p)) return false;
  patchJob(t, { pauseAt: null, repeatOn: null });
  stopAtBoard(t, at);
  return true;
}
