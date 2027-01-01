/** A job that stands at a breakpoint (H75), and how it comes back there when Resume did not start the spindle. */
import { w43, type SentLine } from '@synthetos/safety';
import { patchJob } from '../jobState.ts';
import type { JobState } from '../types.ts';
import type { JobLayerTx } from './contract.ts';
import { job, queue } from './shared.ts';

/** The stop the job stands at, or goes on from, is a breakpoint. */
export function fromBreakpoint(j: JobState): boolean {
  return j.stop?.kind === 'breakpoint';
}

/** W43 alone: whether the spindle is on is the board's to report, in the title and on the spindle tile. */
export function breakpointText(j: JobState, index: number): string {
  return w43({ line: (j.lines[index] as SentLine).sourceLine });
}

/** A Pause before the spindle started: back at the breakpoint, where the button says that it will. */
export function pausedAtBreakpoint(t: JobLayerTx, j: JobState): boolean {
  if (j.phase !== 'pausing' || !fromBreakpoint(j) || j.resumeSteps.length === 0) return false;
  backToBreakpoint(t);
  return true;
}

/** Back at the breakpoint: the next Resume starts the spindle anew, and its button says so again. */
function backToBreakpoint(t: JobLayerTx, message?: string): void {
  const j = job(t.s);
  const { index } = j.stop as NonNullable<JobState['stop']>;
  t.set({ base: 'PROGRAM_PAUSED' });
  patchJob(t, { phase: 'breakpoint', resumeSteps: [], passed: null, repeatOn: null, pauseAt: null, message: message ?? breakpointText(j, index) });
}

/** The M3 or M4 failed, and the spindle may turn all the same: `M5`. The coolant is as it was, so no `M9`. */
export function startFailedAtBreakpoint(t: JobLayerTx, message: string): void {
  backToBreakpoint(t, message);
  queue(t, { token: 'gc', purpose: 'motion', line: 'M5', intent: 'spindleOffNow', offWrite: {} });
}
