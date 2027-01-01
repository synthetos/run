import type { ModesFinished } from './loadTicket.ts';
import { type Response } from '@synthetos/protocol';
import {
  type Decision,
  type SanitizeResult
} from '@synthetos/safety';
import { pairAxisUnits } from '../axisUnits.ts';
import { noteModeRead } from '../boardModes.ts';
import { startModesStep } from '../jobModes.ts';
import { jobActive, jobEvent, patchJob } from '../jobState.ts';
import { travelStartRefusal } from '../jobTravel.ts';
import { clearMotionNotice, idleBase } from '../motion.ts';
import { lineGivenUp } from '../owedLines.ts';
import { startBlock } from '../zeroBlock.ts';
import type { LoadFinished, JobReportSummary, JobState, PendingRead, SessionIntent } from '../types.ts';
import { type JobLayerTx } from './contract.ts';
import { JOB_LIMITS } from './limits.ts';
import { ALLOWED, deny, jobsCapable, prepReads, queue, startFailed } from './shared.ts';

/** FNV-1a (32 bit) of the text, as 8 hex digits: an identity for the page to compare, not a security hash. */
export function textHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Load or unload a job (the matrix has allowed `loadJob` or `unloadJob`). */
export function onLoadJob(t: JobLayerTx, request: Extract<SessionIntent, { intent: 'loadJob' }>, at: number): Decision {
  const s = t.s;
  if (jobActive(s)) return deny('A job is running.', 'Stop or finish it first.');
  if (request.job === null) return unload(t);
  if (!jobsCapable(s, t.config)) return deny('Jobs are not available with this release or this board.', 'Use the bench or staging build with an approved edge-next board.');
  if (s.motion !== null || s.rxm.step !== null || s.queue.some((q) => q.purpose === 'jobPrep')) return deny('The machine is busy.', 'Wait until it is idle.');
  if (s.base !== 'IDLE_UNHOMED' && s.base !== 'IDLE_HOMED' && s.base !== 'CONNECTED_UNKNOWN') return deny('A job is loaded only while the machine is idle.', 'Wait until the machine is idle.');
  const { name, text, c22 } = request.job;
  const refusal = fileRefusal(name, text);
  if (refusal !== null) return refusal;
  const id = (s.job?.id ?? 0) + 1;
  t.set({ job: emptyJob(id, name, text, c22 === true), queue: [...s.queue, ...prepReads(s)] });
  jobEvent(t, at, 'info', `Loaded ${name}: checking every line with this board's limits and offsets.`);
  return ALLOWED;
}

function emptyJob(id: number, name: string, text: string, c22: boolean): JobState {
  return {
    id,
    name,
    hash: textHash(text),
    bytes: text.length,
    phase: 'loading',
    source: { text, c22 },
    lines: [],
    secondsFrom: [],
    report: null,
    next: 0,
    acked: 0,
    free: null,
    breakpoints: [],
    passed: null,
    stop: null,
    confirmed: 0,
    refused: null,
    toolChange: null,
    resumeSteps: [],
    startedAt: null,
    endedAt: null,
    pauseAt: null,
    message: null,
    events: [],
    rxmFrom: null,
    jobFlag: null,
    feedLimit: null,
    faultStopAt: null,
    stopping: false,
  };
}

/** One prep read was answered (or arrived damaged: `r` null). When the last is in, the file is sanitised. */
export function onJobPrepAnswer(t: JobLayerTx, e: PendingRead, r: Response | null, at: number): void {
  const value = r === null ? null : (r.r[e.token] ?? null);
  t.set({ values: { ...t.s.values, [e.token]: { value, status: r === null ? -1 : r.footer.status, at } } });
  noteModeRead(t, e.token, r === null ? -1 : r.footer.status, value);
  if (e.token === 'unit') pairAxisUnits(t);
  if (t.s.queue.some((q) => q.purpose === 'jobPrep')) return;
  if (t.s.job?.phase === 'loading') {
    patchJob(t, { axisReadings: t.s.values, check: { purpose: 'load', epoch: t.s.epoch, source: t.s.job.source } });
  } else if (t.s.job?.phase === 'checking') {
    if (t.s.job.startModes?.written) finishModes(t, at, t.s.job.startModes.needs);
    else patchJob(t, { check: { purpose: 'modes', epoch: t.s.epoch, source: t.s.job.source } });
  }
}

/**
 * The prep reads were dropped (a timeout, a fault, a lost link): a load fails with nothing sanitised; a Start's
 * re-check (R3) ends the job before anything was sent.
 */
export function abandonLoad(t: JobLayerTx, at: number, why: string, retryCheck = false): void {
  const j = t.s.job;
  if (j === null || (j.phase !== 'loading' && j.phase !== 'checking')) return;
  if (j.phase === 'checking') return abandonStart(t, at, `the file could not be checked again (${why})`);
  t.set({ queue: withoutPrep(t.s) });
  // Re-zero only refreshed the next review. The previous run's result
  // and receipt still belong to it if the refresh could not finish.
  if (j.previousEnd) {
    patchJob(t, { phase: j.previousEnd, previousEnd: undefined, check: undefined });
    jobEvent(t, at, 'info', `The file could not be checked: ${why}.`);
    return;
  }
  patchJob(t, { phase: 'blocked', check: undefined, retryCheck, message: `The file could not be checked: ${why}.` });
  jobEvent(t, at, 'error', `The file could not be checked: ${why}.`);
}

/** Ends a Start whose check did not finish, before anything was sent, and says why. */
export function abandonStart(t: JobLayerTx, at: number, why: string): void {
  t.set({ queue: withoutPrep(t.s) });
  patchJob(t, { check: undefined });
  startFailed(t, at, `The job did not start: ${why}.`);
}

export function checkedText(result: Pick<SanitizeResult, 'lines'>, report: JobReportSummary): string {
  return report.blocked
    ? `Checked with this board's values: ${report.counts.block} ${report.counts.block === 1 ? 'finding stops' : 'findings stop'} this file.`
    : `Checked with this board's values: ${result.lines.length} lines to send${report.toolChanges.length > 0 ? `, ${report.toolChanges.length} tool ${report.toolChanges.length === 1 ? 'change' : 'changes'}` : ''}.`;
}

/**
 * The prep reads taken at Start are in (R3): the file is sanitised again with the board's values as they are now.
 * What the check found stops the start; otherwise the line mode is checked next (PREAMBLE goes on).
 */
export function finishModes(t: JobLayerTx, at: number, needs: NonNullable<ModesFinished['needs']>): void {
  // OD-19: the modes the preview assumes, written and read back first when the file relies on them (jobModes.ts).
  const modes = startModesStep(t, at, prepReads(t.s), needs);
  if (modes.kind === 'wait') return;
  if (modes.kind === 'refused') {
    startFailed(t, at, modes.text);
    return;
  }
  // OD-24 (review M1): the values this check uses, kept for the Resume re-check after a Z re-zero.
  const source = t.s.job!.source;
  patchJob(t, { axisReadings: t.s.values, startValues: t.s.values, lastZeros: undefined, check: { purpose: 'start', epoch: t.s.epoch, source } });
}

export function finishStart(t: JobLayerTx, at: number, result: NonNullable<LoadFinished['plan']>): void {
  const { report } = result;
  patchJob(t, { lines: result.lines, secondsFrom: result.secondsFrom, report });
  if (report.blocked) {
    t.cancel('job');
    t.set({ base: idleBase(t.s) });
    patchJob(t, { phase: 'blocked', startedAt: null, message: `The job did not start. ${checkedText(result, report)}` });
    jobEvent(t, at, 'error', `The job did not start. ${checkedText(result, report)}`);
    return;
  }
  // OD-24: a travel finding that appears only now (the board as read at Start) needs the C40 the Start did not carry.
  const travel = travelStartRefusal(report, t.s.job?.travelConfirmed);
  if (travel !== null) {
    startFailed(t, at, `The job did not start. ${travel}`);
    return;
  }
  // The same for a saved zero that is open: the file is checked again with the system the board is in now.
  const zero = startBlock(t.s, report);
  if (zero !== null) {
    startFailed(t, at, `The job did not start. ${zero.text}`);
    return;
  }
  if (lineGivenUp(t.s) !== undefined) {
    // The polls at Start did not settle it: the first job line would be taken for it.
    startFailed(t, at, 'The job did not start: the board did not answer in time.');
    return;
  }
  jobEvent(t, at, 'info', `${checkedText(result, report)} Checking the line mode.`);
  t.set({ rxm: { ...t.s.rxm, step: { kind: 'read', purpose: 'job', value: 1 }, detail: null } });
  patchJob(t, { phase: 'preparing' });
  clearMotionNotice(t);
  queue(t, { token: 'rxm', purpose: 'lineMode' });
  t.arm('job', JOB_LIMITS.drainPollMs);
}

function fileRefusal(name: string, text: string): Decision | null {
  if (typeof name !== 'string' || name.trim() === '' || name.length > 200) return deny('The file needs a name.', 'Open the file again.');
  if (typeof text !== 'string' || text.length === 0) return deny('The file is empty.', 'Open another file.');
  if (text.length > JOB_LIMITS.maxBytes) return deny(`The file is larger than ${JOB_LIMITS.maxBytes / 1024 / 1024} MB.`, 'Split the job.');
  return null;
}

function withoutPrep(s: JobLayerTx['s']) {
  return s.queue.filter(q => q.purpose !== 'jobPrep' && q.intent !== 'jobModes');
}

function unload(t: JobLayerTx): Decision {
  const { job } = t.s;
  if (job && (job.stopping || job.faultStopAt !== null)) return deny('A job is running.', 'Stop or finish it first.');
  t.set({ job: null, queue: withoutPrep(t.s) });
  return ALLOWED;
}
