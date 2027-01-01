import {
  w37,
  type SentLine
} from '@synthetos/safety';
import { jobEvent, patchJob } from '../jobState.ts';
import { queueModeReads } from '../modes.ts';
import { idleBase } from '../motion.ts';
import { motionLineKind } from '../motionLines.ts';
import { commanded, noteCarriedOut } from '../jobCommanded.ts';
import { noteOffMissed, OUTPUTS_MAY_BE_ON } from '../outputsDropped.ts';
import type { JobReportSummary, JobState } from '../types.ts';
import { breakpointText, fromBreakpoint, startFailedAtBreakpoint } from './atBreakpoint.ts';
import { type JobLayerTx } from './contract.ts';
import { stepAnsweredInPause } from './earlyHold.ts';
import { feedLimitLine } from './runtime.ts';
import { dataSettled, job, queue, startFailed } from './shared.ts';
import { fileStartsAt } from './spindleFollows.ts';
import { stopUnread } from '../stopPosition.ts';
import { toolZeroReads } from '../toolZero.ts';
import { readStopPosition } from './readStop.ts';

/**
 * A motion line of the job layer was answered: a tool change's `M5` or `M9` (`outputsOff`, R6), or a resume step.
 * A refused shutdown line fails the job closed (the outputs may still be on); a refused resume step ends the
 * resume (the job stays at the tool change). Returns false when the answer is not the job layer's.
 */
export function onJobMotionAnswer(t: JobLayerTx, line: string | undefined, status: number, at: number): boolean {
  const j = t.s.job;
  if (j === null || leftToStop(j, status !== 0)) return false;
  // OD-19: the start-modes line; its read-back decides, a refusal ends the start at once.
  if (j.phase === 'checking') {
    if (status !== 0) startFailed(t, at, `The job did not start: the controller refused ${String(line)} (status ${status}).`);
    return true;
  }
  if (j.phase === 'outputsOff') {
    if (status !== 0) {
      outputsOffFailed(t, at, `the controller refused ${String(line)} (status ${status})`);
      return true;
    }
    // Both M5 and M9 answered with status 0 (one line at a time, in order): now the card may say they are off, as
    // soon as the position to come back to is read (reducers/answerCases.ts comes here again with it).
    if (!dataSettled(t.s)) return true;
    if (stopUnread(j)) readStopPosition(t);
    else changeReady(t, at);
    return true;
  }
  if (!goingBack(j)) return false;
  if (status !== 0) {
    resumeFailed(t, line, at, `The controller refused ${String(line)} (status ${status})`);
  } else if (j.resumeSteps[0]?.queued && j.resumeSteps[0].line === line) {
    patchJob(t, { resumeSteps: j.resumeSteps.slice(1) });
    stepAnsweredInPause(t, j);
  }
  return true;
}

/** On the way back after a tool change, or a Pause was pressed on it. No line is owed any more once that is confirmed. */
function goingBack(j: JobState): boolean {
  return j.phase === 'resuming' || (j.phase === 'pausing' && j.resumeSteps.length > 0);
}

/**
 * Stop job wins: what is answered after the press belongs to its own sequence, and nothing brings the card back.
 * Only an `M5` or `M9` that fails still ends the job here, with the E-stop advice (R6).
 */
function leftToStop(j: JobState, failed: boolean): boolean {
  return j.stopping && !(failed && j.phase === 'outputsOff');
}

/** A motion line of the job layer went unanswered (the answer timer, `readAnswerMs`): fail closed (R6). */
export function onJobMotionTimeout(t: JobLayerTx, line: string | undefined, at: number): void {
  const j = t.s.job;
  if (j === null || leftToStop(j, true)) return;
  if (j.phase === 'checking') {
    startFailed(t, at, `The job did not start: the controller did not answer ${String(line)} in time.`);
    return;
  }
  if (j.phase === 'outputsOff') {
    outputsOffFailed(t, at, `the controller did not answer ${String(line)} in time`);
    return;
  }
  if (j.phase === 'resuming') {
    t.set({ queue: t.s.queue.filter((q) => q.purpose !== 'motion') });
    resumeFailed(t, line, at, `The controller did not answer ${String(line)} in time`);
  }
}

/**
 * Back to the card. The spindle and coolant lines come last on the way back: when it fails at one of them, the spindle
 * may be turning again, and the card says it is off (W37). So `M5` and `M9` go first, as when the job stopped.
 */
function resumeFailed(t: JobLayerTx, line: string | undefined, at: number, why: string): void {
  if (fromBreakpoint(job(t.s))) {
    jobEvent(t, at, 'error', `${why}.`);
    startFailedAtBreakpoint(t, `${why}.`);
    return;
  }
  const kind = motionLineKind(String(line));
  patchJob(t, { phase: 'toolChange', resumeSteps: [], passed: null });
  jobEvent(t, at, 'error', `${why}; the job is still at the tool change.`);
  if (kind === 'spindle' || kind === 'coolant') turnOff(t);
}

function turnOff(t: JobLayerTx): void {
  const j = job(t.s);
  const { index } = j.toolChange as NonNullable<JobState['toolChange']>;
  // `offWrite`: when a read before them gets no answer, both still go out (reducers/timers.ts, finishTimeout).
  queue(t, { token: 'gc', purpose: 'motion', line: 'M5', intent: 'spindleOffNow', offWrite: {} });
  queue(t, { token: 'gc', purpose: 'motion', line: 'M9', intent: 'spindleOffNow', offWrite: {} });
  patchJob(t, {
    phase: 'outputsOff',
    message: `Tool change at line ${(j.lines[index] as SentLine).sourceLine}: turning the spindle and coolant off (M5, M9). Wait for the card.`,
  });
}

/** The spindle or coolant could not be confirmed off at a tool change (R6): the job ends, the outputs may be on. */
function outputsOffFailed(t: JobLayerTx, at: number, why: string): void {
  const j = job(t.s);
  const line = j.lines[(j.toolChange as NonNullable<JobState['toolChange']>).index]?.sourceLine ?? 0;
  const text = `The job ended at the tool change at line ${line}: ${why}. ${OUTPUTS_MAY_BE_ON}`;
  t.cancel('job');
  noteOffMissed(t, t.s.queue); // an M9 behind a lost M5 is not sent any more
  t.set({ queue: t.s.queue.filter((q) => q.purpose !== 'motion'), base: idleBase(t.s), notices: { ...t.s.notices, adviseEstop: true } });
  patchJob(t, { phase: 'failed', message: text, endedAt: at, toolChange: null, stop: null });
  jobEvent(t, at, 'error', text);
}

/** `M5` and `M9` are answered (R6): the tool-change card (W37) and its Resume, jog and Z re-zero are offered. */
function changeReady(t: JobLayerTx, at: number): void {
  const j = job(t.s);
  const tc = j.toolChange as NonNullable<JobState['toolChange']>;
  patchJob(t, { phase: 'toolChange', message: w37() });
  for (const token of toolZeroReads(t.s)) queue(t, { token, purpose: 'seed' });
  jobEvent(t, at, 'toolchange', `Spindle and coolant off (M5 and M9 answered). Tool change at line ${j.lines[tc.index]?.sourceLine ?? 0}${tc.tool === null ? '' : `: T${tc.tool}`}.`, j.lines[tc.index]?.sourceLine);
}

function endReached(t: JobLayerTx, j: JobState, at: number): void {
  if (j.feedLimit !== null) {
    queue(t, { token: 'rt', purpose: 'jobRuntime', line: feedLimitLine(0) });
    if (t.s.rtLeaves.includes('fg')) queue(t, { token: 'rt', purpose: 'jobRuntime', line: '{"rt":{"fg":0}}' });
  }
  // No line count: the job card counts the file's lines, and this count (lines sent to the board) differs from it.
  const text = `Job finished${endOutputs(j)}.`;
  t.set({ base: idleBase(t.s) });
  patchJob(t, { phase: 'done', message: text, endedAt: at, stop: null });
  jobEvent(t, at, 'info', text);
}

/** How the file leaves the spindle and the coolant; nothing about one it never commanded. */
function endOutputs(j: JobState): string {
  // A job is sanitised before it can start, so its report exists.
  const end = (j.report as JobReportSummary).endState;
  const on = { spindle: end.spindle !== 'off', coolant: end.mist || end.flood };
  const said = commanded(j.lines);
  const named = (['spindle', 'coolant'] as const).filter((output) => on[output] || said[output]);
  if (named.length === 0) return '';
  if (named.length === 2 && !on.spindle && !on.coolant) return ': spindle and coolant commanded off';
  return `: ${named.map((output) => `${output} ${on[output] ? 'ON' : 'off'}`).join(', ')} (commanded)`;
}

export function stopReached(t: JobLayerTx, at: number, stop: NonNullable<JobState['stop']>): void {
  const j = job(t.s);
  t.cancel('job');
  // At rest at the stop: every answered line up to it is carried out. A board's own stop can have answered lines behind it.
  noteCarriedOut(t, j, Math.min(j.acked, stop.index + 1));
  if (stop.kind === 'end') return endReached(t, j, at);
  const line = (j.lines[stop.index] as SentLine).sourceLine;
  t.set({ base: 'PROGRAM_PAUSED' });
  if (stop.kind === 'toolChange') {
    const tc = (j.lines[stop.index] as SentLine).toolChange as NonNullable<SentLine['toolChange']>;
    // H74: the spindle and coolant go off before anyone reaches in. The card says so (W37) only once M5 and M9
    // are each answered with status 0 (`outputsOff`, R6); a refusal or a missing answer ends the job closed.
    // The job's units and distance mode, read at rest after every line of the job was answered and before M5, so
    // they are known when the card comes (modes.ts): the last pushed report may predate the job's last mode change.
    queueModeReads(t, 'toolChange');
    patchJob(t, { toolChange: { index: stop.index, ...tc, spindleAt: fileStartsAt(j.lines, stop.index), at: null, units: undefined, dist: undefined, stoppedAt: at } });
    turnOff(t);
    jobEvent(t, at, 'toolchange', `Tool change at line ${line}${tc.tool === null ? '' : `: T${tc.tool}`}: sending M5 and M9.`, line);
    return;
  }
  if (stop.kind === 'breakpoint') {
    const text = breakpointText(j, stop.index);
    patchJob(t, { phase: 'breakpoint', message: text });
    jobEvent(t, at, 'info', text, line);
    return;
  }
  const text = `Program stop at line ${line}: the spindle and coolant may still be running.`;
  patchJob(t, { phase: 'programStop', message: text, reportedLine: stop.index + 1, restedAt: stop.index + 1 });
  jobEvent(t, at, 'warn', text, line);
}
