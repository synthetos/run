import { w40 } from '@synthetos/safety';
import { ACTIVE_PHASES, failJob, jobActive, patchJob } from '../jobState.ts';
import { beginHold, clearUnsent } from '../motion.ts';
import { type JobLayerTx } from './contract.ts';
import { owedMove } from './earlyHold.ts';
import { JOB_LIMITS } from './limits.ts';
import { jobsCapable } from './shared.ts';

/** Stop job / Spindle off during a job: the motion layer's flush sequence; this marks the job as stopping. */
export function onJobStop(t: JobLayerTx, at: number): boolean {
  const j = t.s.job;
  if (j === null || !ACTIVE_PHASES.has(j.phase) || !jobsCapable(t.s, t.config)) return false;
  clearUnsent(t);
  if (j.phase === 'checking') {
    // The check is over: its reads are dropped (R3), and the start-modes line if it has not gone out yet (OD-19). A
    // line-mode write is let finish (the EEPROM stall). The spindle may be on from before Start, so the full stop runs.
    t.set({ queue: t.s.queue.filter((q) => q.purpose !== 'jobPrep' && q.intent !== 'jobModes') });
    patchJob(t, { phase: 'preparing', check: undefined });
  }
  patchJob(t, { stopping: true, repeatOn: owedMove(t.s, j), faultStopAt: null, resumeSteps: [] });
  t.cancel('job');
  if (t.s.motion?.reason === 'stopJob') return false; // already stopping: the motion layer re-sends `!`
  beginHold(t, 'stopJob', at);
  return true;
}

/** The board reset during the job (H72): everything queued is gone. */
export function onJobReset(t: JobLayerTx, at: number): void {
  if (!jobActive(t.s)) return;
  failJob(t, at, w40());
  t.set({ expected: t.s.expected.filter((e) => e.purpose !== 'job') });
}

/** The link dropped during the job (H71). */
export function onJobLinkLost(t: JobLayerTx, at: number): void {
  if (!jobActive(t.s)) return;
  failJob(t, at, 'The connection was lost. The machine may keep running what it had queued.');
}

/**
 * A FAULT latched during the job. Integrity: end it at once with the flush sequence (SAFETY §3 effect 3; the
 * maintainer's sequence in Phase 3, ^D stays unused). Liveness: the grace period, then the same (effect 4).
 */
export function onJobFault(t: JobLayerTx, ...[kind, detail, at, linkUsable]: [kind: 'integrity' | 'liveness', detail: string, at: number, linkUsable: boolean]): void {
  if (!jobActive(t.s)) return;
  failJob(t, at, `The job ended. ${detail.replace(/\.$/, '')}.`);
  if (!linkUsable) return;
  if (kind === 'liveness') {
    patchJob(t, { faultStopAt: at + JOB_LIMITS.faultGraceMs });
    t.arm('job', JOB_LIMITS.faultGraceMs);
    return;
  }
  patchJob(t, { stopping: true });
  beginHold(t, 'stopJob', at);
}
