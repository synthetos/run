/**
 * Small, shared pieces of the Phase 3 job layer (SAFETY §4.4a): what counts as an active job, and the few job
 * updates the motion layer makes when a stop sequence ends, an alarm stops the machine or the link goes. Kept
 * apart from job.ts so that motion.ts and job.ts can both use them without an import cycle.
 *
 * Pure functions over the reducer's transition; nothing here touches a port or a clock.
 */
import { STOP_TEXT, w42 } from '@synthetos/safety';
import type { SentLine } from '@synthetos/safety';
import { OUTPUTS_MAY_BE_ON } from './outputsDropped.ts';
import type { JobEvent,JobPhase, JobState, PendingRead, SessionEffect, SessionState, TimerId } from './types.ts';

/** The transition, as the job layer uses it (the reducer's `Tx`). */
export interface JobTx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
  emit(effect: SessionEffect): void;
  arm(id: TimerId, ms: number): void;
  cancel(id: TimerId): void;
}

/** Phases in which a job owns the machine: no other motion, no settings write, no disconnect. */
export const ACTIVE_PHASES: ReadonlySet<JobPhase> = new Set(['checking', 'preparing', 'running', 'draining', 'ending', 'pausing', 'paused', 'refused', 'outputsOff', 'toolChange', 'breakpoint', 'programStop', 'resuming']);

/** Most events a job keeps (the Live job tab shows them). */
export const MAX_JOB_EVENTS = 60;

export function jobActive(s: SessionState): boolean {
  return s.job !== null && ACTIVE_PHASES.has(s.job.phase);
}

export function patchJob(t: JobTx, patch: Partial<JobState>): void {
  t.set({ job: { ...(t.s.job as JobState), ...patch } });
}

export function jobEvent(t: JobTx, at: number, kind: JobEvent['kind'], text: string, line?: number): void {
  const job = t.s.job as JobState;
  const event: JobEvent = line === undefined ? { t: at, kind, text } : { t: at, kind, text, line };
  patchJob(t, { events: [...job.events, event].slice(-MAX_JOB_EVENTS) });
}

/**
 * Every job line still owed an answer is marked late: after `%` (the board drops its line buffers), an alarm
 * (the board rejects them one by one) or a fault, their answers may or may not come. A late answer is consumed;
 * a later data answer drops the late ones before it.
 */
export function forgetJobLines(t: JobTx): void {
  if (t.s.job?.repeatOn) patchJob(t, { repeatOn: null });
  if (!t.s.expected.some((e) => e.purpose === 'job' && !e.late)) return;
  t.set({ expected: t.s.expected.map((e) => (e.purpose === 'job' ? { ...e, late: true } : e)) });
}

/**
 * `jobFlag` is noted as its line is queued. When a stop drops lines that were never written, the board still has what
 * it had before the first of them: off before a start or a Resume, on before the flag goes off.
 */
export function jobFlagUnsent(t: JobTx, dropped: readonly PendingRead[]): void {
  const first = dropped.find((q) => q.purpose === 'jobRuntime' && q.line?.startsWith('{"rt":{"job":'));
  if (first !== undefined && t.s.job !== null) patchJob(t, { jobFlag: first.line === '{"rt":{"job":0}}' ? 1 : 0 });
}

/** `%` was written: it clears the board's job flag (edge-next runtime.c, rt_job_end). */
export function jobFlagFlushed(t: JobTx): void {
  if (t.s.job?.jobFlag === 1) patchJob(t, { jobFlag: 0 });
}

export function stopLocation(job: JobState) {
  const n = job.reportedLine;
  return n == null ? null : { n, line: (job.lines[n - 1] as SentLine).sourceLine };
}

/**
 * A stop sequence (Stop job, Spindle off, a fault) finished for this job: queue cleared, spindle and coolant off.
 * `unconfirmed`: what to say instead when they could not be confirmed off.
 */
export function jobStopped(t: JobTx, at: number, unconfirmed?: string): void {
  const job = t.s.job;
  if (job === null || !(ACTIVE_PHASES.has(job.phase) || job.stopping)) return;
  const taken = job.stoppedAt ?? stopLocation(job);
  const line = taken?.line;
  const text = unconfirmed ?? (line === undefined ? STOP_TEXT.stopped : w42({ line }));
  t.cancel('job');
  if (job.phase === 'failed') {
    // Whether the outputs may be on is the stop's to say now: what the tool change said of it before goes.
    const ended = (job.message ?? 'The job ended.').replace(` ${OUTPUTS_MAY_BE_ON}`, '');
    patchJob(t, { stopping: false, message: `${ended} ${text.replace(/\.$/, '')}.`, endedAt: job.endedAt ?? at, faultStopAt: null, stoppedAt: taken });
  } else {
    patchJob(t, { phase: 'stopped', stopping: false, message: text, endedAt: at, faultStopAt: null, stoppedAt: taken });
  }
  jobEvent(t, at, 'warn', text, line);
}

/** The stop of this job goes on, but its M5 or M9 failed. A job that failed before keeps why, until the stop has ended. */
export function stopUnconfirmed(t: JobTx): void {
  if (t.s.job?.stopping && t.s.job.phase !== 'failed') patchJob(t, { message: OUTPUTS_MAY_BE_ON });
}

/** The job ended without a stop sequence of its own (an alarm, a reset, a lost link). */
export function failJob(t: JobTx, at: number, text: string): void {
  const job = t.s.job;
  if (job === null || !ACTIVE_PHASES.has(job.phase)) return;
  const taken = stopLocation(job);
  const line = taken?.line;
  t.cancel('job');
  patchJob(t, { phase: 'failed', message: text, endedAt: at, resumeSteps: [], stoppedAt: taken });
  forgetJobLines(t);
  jobEvent(t, at, 'error', text, line);
}
