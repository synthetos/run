import {
  type Decision,
  type Intent
} from '@synthetos/safety';
import { forgetBoardModes } from '../boardModes.ts';
import { jobEvent, patchJob } from '../jobState.ts';
import { zerosGoneOnWith } from '../jobTravel.ts';
import { receipt, resumeSteps } from './resumeCheck.ts';
import { clearUnsent, POLL_TOKENS, requestPoll } from '../motion.ts';
import { ABSOLUTE_MM_LINE, motionLineKind, restoreLine, returnXYLine, safeZLine, spindleLine } from '../motionLines.ts';
import { OVERRIDE_TOKENS, type OverrideState } from '../overrides/model.ts';
import { savePending } from '../offsetSave.ts';
import { lineGivenUp, settlingPolls } from '../owedLines.ts';
import type { JobState, SessionIntent, SessionState } from '../types.ts';
import { startBlock } from '../zeroBlock.ts';
import { fromBreakpoint } from './atBreakpoint.ts';
import { type JobLayerTx } from './contract.ts';
import { owedMove, takeBackStep } from './earlyHold.ts';
import { JOB_LIMITS } from './limits.ts';
import { onJobMotionTimeout } from './outputs.ts';
import { sendJobFlag } from './runtime.ts';
import { ALLOWED, deny, job, jobsCapable, queue, writeRealtime } from './shared.ts';

const OVERRIDE_READS: ReadonlySet<string> = new Set(OVERRIDE_TOKENS);

/** Pause (`!`) during a job. Returns false when the job layer does not handle it (the caller sends `!` alone). */
export function onJobPause(t: JobLayerTx, at: number): boolean {
  const j = t.s.job;
  if (j === null || !jobsCapable(t.s, t.config) || t.s.motion !== null) return false;
  // Still preparing: the line mode is set to the end, then the job holds before its first line (lineMode.ts).
  if (j.phase === 'preparing' && j.pauseAt === null) {
    sendHold(t, at);
    patchJob(t, { pauseAt: at, toolIn: undefined });
    jobEvent(t, at, 'info', 'Pause: feedhold sent.');
    return true;
  }
  if (j.phase === 'resuming') takeBackStep(t);
  else if (j.phase !== 'running' && j.phase !== 'draining' && j.phase !== 'ending') return false;
  pauseJob(t, at, 'pause');
  return true;
}

function sendHold(t: JobLayerTx, at: number): void {
  writeRealtime(t, 'feedhold', 'feedhold');
  t.set({ notices: { ...t.s.notices, pauseRequestedAt: at } });
}

export function pauseJob(t: JobLayerTx, at: number, why: 'pause' | 'refused'): void {
  sendHold(t, at);
  patchJob(t, { phase: why === 'refused' ? 'refused' : 'pausing', confirmed: 0, pauseAt: at, toolIn: undefined,
    repeatOn: why === 'pause' ? owedMove(t.s, job(t.s)) : null });
  if (why === 'pause') jobEvent(t, at, 'info', 'Pause: feedhold sent.');
  requestPoll(t);
  t.arm('job', JOB_LIMITS.drainPollMs);
}

/** True while the board owes an answer that Resume must wait for: every one but job lines and, at a hold, a breakpoint or a program stop, the reads of the live-override values. */
function owesAnswer(s: OverrideState, held: boolean): boolean {
  const o = s.overrides;
  // A change of the feed or the spindle can sit in the queue behind such a read: then nothing is passed over.
  // At a breakpoint or a program stop the board is drained and at rest, whether it reports a hold or not.
  const { phase } = job(s);
  const stopped = held || phase === 'breakpoint' || phase === 'programStop';
  const quiet = stopped && o !== undefined && o.pending === null && o.next === undefined;
  const passed = (e: SessionState['expected'][number]): boolean => quiet && e.purpose === 'request' && OVERRIDE_READS.has(e.token);
  return s.rxm.step !== null || s.expected.some((e) => !e.late && e.purpose !== 'job' && !passed(e));
}
/**
 * An answer is owed. That includes a G-code line that was given up: the job's next line would be taken for it, so the
 * polls that settle it are asked for, and a second press goes on.
 */
function stillAnswering(t: JobLayerTx): boolean {
  const s = t.s;
  if (lineGivenUp(s) === undefined) return false;
  if (!s.queue.some((q) => q.purpose === 'poll')) t.set({ queue: [...s.queue, ...settlingPolls(s, POLL_TOKENS)] });
  return true;
}

/** What the board and its zeros say against going on now. */
function boardRefusal(t: JobLayerTx, j: JobState, held: boolean): Decision | null {
  if (savePending(t.s)) return deny('Wait a moment.', '');
  if (owesAnswer(t.s, held) || stillAnswering(t) || t.s.positionCount.look !== undefined) return deny('The controller is still answering.', 'Wait a moment.');
  const zero = startBlock(t.s, j.report);
  return zero === null ? null : deny(zero.text, 'Use Stop job to end the job.');
}

/** Resume a paused or stopped job (the matrix has allowed `resume`: HELD or PROGRAM_PAUSED, no overlay). */
export function onJobResume(t: JobLayerTx, request: Extract<SessionIntent, { intent: 'resume' }>, at: number): Decision {
  const decision = resume(t, request, at);
  // "Not sent" spoke of the press before this one. A check that only starts here (`check`) may still refuse the Resume:
  // its answer comes here again, with the receipt, and decides.
  if (decision.allowed && (receipt(request) !== undefined || !t.s.job?.check)) clearUnsent(t);
  return decision;
}

function resume(t: JobLayerTx, request: Extract<SessionIntent, { intent: 'resume' }>, at: number): Decision {
  const s = t.s;
  const j = s.job;
  /* c8 ignore next -- the reducer calls this only for an active job */
  if (j === null) return deny('No job is paused.', 'Nothing to do.');
  const held = s.live.hold !== undefined && s.live.hold !== 0;
  const refused = boardRefusal(t, j, held);
  if (refused !== null) return refused;
  switch (j.phase) {
    case 'paused':
    case 'programStop':
      return j.resumeSteps.length > 0 ? goOnBack(t, held, at) : goOn(t, held, at);
    case 'refused': {
      if (request.skip !== true) return deny('A line was refused.', 'Use Stop job, or skip the line and continue.');
      if (j.confirmed < 2 && j.pauseAt !== null) return deny('The hold is not confirmed yet.', 'Wait a moment.');
      if (held) writeRealtime(t, 'resume', 'jobLine');
      patchJob(t, { refused: null });
      continueJob(t, at, 'Skipped the refused line and resumed.');
      return ALLOWED;
    }
    case 'breakpoint':
      return leaveBreakpoint(t, request, held, at);
    case 'toolChange':
      return resumeToolChange(t, request, at);
    default:
      return deny('The job is not paused.', 'Wait for the pause to complete.');
  }
}

/** Paused, or at a program stop, in the file itself. */
function goOn(t: JobLayerTx, held: boolean, at: number): Decision {
  if (held) writeRealtime(t, 'resume', 'jobLine');
  continueJob(t, at, 'Resumed.');
  return ALLOWED;
}

/**
 * On from a breakpoint. When Spindle off was pressed there, and the file has it on, the file's own M3 or M4 goes first
 * and its answer is waited for; then the next line (H75).
 */
function leaveBreakpoint(t: JobLayerTx, request: Extract<SessionIntent, { intent: 'resume' }>, held: boolean, at: number): Decision {
  const { index, spindleOff } = job(t.s).stop as NonNullable<JobState['stop']>;
  const steps: { line: string; intent: Intent }[] = [];
  const refusal = spindleOff === undefined ? null : appendSpindleSteps(steps, spindleOff, request, CONFIRM_START);
  if (refusal !== null) return refusal;
  if (held) writeRealtime(t, 'resume', 'resume'); // a Pause was pressed here
  patchJob(t, { passed: index });
  if (steps.length === 0) {
    continueJob(t, at, BREAKPOINT_LEFT);
    return ALLOWED;
  }
  patchJob(t, { phase: 'resuming', resumeSteps: steps, confirmed: 0, message: null });
  nextResumeStep(t, at);
  return ALLOWED;
}

/**
 * Paused on the way back after a tool change: on with the lines that are left, once the machine is at rest again. One
 * whose answer was lost goes out again: each of them names an absolute place or state, so a second time changes nothing.
 */
function goOnBack(t: JobLayerTx, held: boolean, at: number): Decision {
  if (held) writeRealtime(t, 'resume', 'resume');
  t.set({ base: 'PROGRAM_PAUSED', notices: { ...t.s.notices, motion: { kind: 'resumed', text: 'Resumed', at } } });
  const resumeSteps = job(t.s).resumeSteps.map(({ line, intent }) => ({ line, intent }));
  patchJob(t, { phase: 'resuming', resumeSteps, confirmed: 0, pauseAt: null, message: null });
  jobEvent(t, at, 'info', 'Resumed.');
  requestPoll(t);
  t.arm('job', JOB_LIMITS.drainPollMs);
  return ALLOWED;
}

function continueJob(t: JobLayerTx, at: number, text: string): void {
  sendJobFlag(t, 1);
  t.set({ base: 'RUNNING', notices: { ...t.s.notices, motion: { kind: 'resumed', text: 'Resumed', at } } });
  forgetBoardModes(t); // N5: the job's own lines run again (after a tool change the jog and the return set them meanwhile)
  patchJob(t, { phase: 'running', stop: null, confirmed: 0, pauseAt: null, repeatOn: null, message: null });
  jobEvent(t, at, 'info', text);
  t.arm('job', JOB_LIMITS.runPollMs);
}

/**
 * After a manual tool change (H74, C34): back to where the job stopped at a safe height if the machine was moved,
 * the spindle (and coolant) again when the file does not restart it (C35), then the M6 line itself, then on.
 */
function resumeToolChange(t: JobLayerTx, request: Extract<SessionIntent, { intent: 'resume' }>, at: number): Decision {
  const s = t.s;
  const j = s.job as JobState;
  // OD-24: offsets read again since the stop (the Z re-zero): the rest of the job is checked against the travel again,
  // from the values read at Start with only the re-zeroed Z offset changed (jobTravel.ts).
  const proof = receipt(request);
  if (proof && proof.ticket !== j.check) return deny('The check expired.', 'Check the machine before resuming.');
  if (!proof && j.check) return deny('Run is checking the file.', 'Wait for the check to finish, then try again.');
  const travel = proof?.travel ?? immediateTravel(s);
  if (!travel) {
    if (s.base !== 'PROGRAM_PAUSED' || j.stopping) return deny('The job is not paused.', 'Wait for the pause to complete.');
    patchJob(t, { check: { purpose: 'resume', source: j.source, epoch: s.epoch, spindleRestart: request.spindleRestart === true } });
    return ALLOWED;
  }
  if (travel.refusal !== null) return deny(travel.refusal, 'Use Stop job to end the job.');
  if (travel.note !== null) jobEvent(t, at, 'warn', travel.note);
  return returnToJob(t, request, at);
}

function returnToJob(t: JobLayerTx, request: Extract<SessionIntent, { intent: 'resume' }>, at: number): Decision {
  const s = t.s;
  const tc = s.job!.toolChange!;
  const steps: { line: string; intent: Intent }[] = [];
  const here = s.live.mpo;
  const back = tc.at;
  // A jog's end is read at rest too (jobOffsets.ts): the last report can be from while it still moved.
  if (back === null || s.live.awaitingAxes !== undefined) return deny('The machine position is not known.', 'Wait for the position to be reported.');
  const moved = tc.returnBegan === true || (['x', 'y', 'z'] as const).some((a) => back[a] !== undefined && (here[a] === undefined || Math.abs((here[a] as number) - (back[a] as number)) > JOB_LIMITS.returnToleranceMm));
  const returnRefusal = appendReturnSteps(steps, here, tc, moved);
  if (returnRefusal !== null) return returnRefusal;
  const spindleRefusal = appendSpindleSteps(steps, tc, request, CONFIRM_RESTART);
  if (spindleRefusal !== null) return spindleRefusal;
  if (tc.mist) steps.push({ line: 'M7', intent: 'resume' });
  if (tc.flood) steps.push({ line: 'M8', intent: 'resume' });
  if (steps.some((x) => motionLineKind(x.line) === undefined)) return deny('The way back is out of range.', 'Stop the job.');
  if (moved && (tc.dist === undefined || tc.units === undefined)) return deny("The job's distance mode or units are not known, so they cannot be put back after the return.", 'Stop the job.');
  patchJob(t, { phase: 'resuming', resumeSteps: steps, passed: tc.index, confirmed: 0, lastZeros: zerosGoneOnWith(s) });
  jobEvent(t, at, 'toolchange', `Resuming after the tool change${steps.length > 0 ? `: ${steps.map((x) => x.line).join(', ')}` : ''}.`, (s.job as JobState).lines[tc.index]?.sourceLine);
  nextResumeStep(t, at);
  return ALLOWED;
}

export function nextResumeStep(t: JobLayerTx, at: number): void {
  const j = job(t.s);
  const [first, ...rest] = j.resumeSteps;
  if (first === undefined) {
    continueJob(t, at, fromBreakpoint(j) ? BREAKPOINT_LEFT : 'Resumed after the tool change.');
    return;
  }
  if (first.queued) {
    // Dropped from the queue with a lost read, never sent: nothing after it may go out, and it is not sent late.
    onJobMotionTimeout(t, first.line, at);
    return;
  }
  const tc = j.toolChange as NonNullable<JobState['toolChange']>;
  patchJob(t, { resumeSteps: [{ ...first, queued: true }, ...rest], confirmed: 0, ...(first.line === ABSOLUTE_MM_LINE ? { toolChange: { ...tc, returnBegan: true } } : {}) });
  queue(t, { token: 'gc', purpose: 'motion', line: first.line, intent: first.intent });
  requestPoll(t);
  t.arm('job', JOB_LIMITS.drainPollMs);
}

function appendReturnSteps(steps: { line: string; intent: Intent }[], here: SessionState['live']['mpo'], tc: NonNullable<JobState['toolChange']>, moved: boolean): Decision | null {
  const back = tc.at;
  if (moved) {
    if (back === null || here.z === undefined || back.x === undefined || back.y === undefined || back.z === undefined) return deny('The machine position is not known.', 'Wait for the position to be reported.');
    // Explicit absolute millimetres on their own answered line first (R1): G53 keeps G91 and G20, under which the
    // "safe" Z would be a distance (down) or inches. Then the job's own modes are put back before it goes on.
    steps.push(
      { line: ABSOLUTE_MM_LINE, intent: 'resume' },
      { line: safeZLine(Math.max(here.z, back.z)), intent: 'resume' },
      { line: returnXYLine(back.x, back.y), intent: 'resume' },
      { line: restoreLine(tc.units, tc.dist), intent: 'resume' },
    );
  }
  return null;
}

const BREAKPOINT_LEFT = 'Resumed from the breakpoint.';

/** A Resume that did not come from a button that says "spindle on" (C35): the refusal for the line Run would send. */
type NotConfirmed = (line: 'M3' | 'M4', rpm: number) => Decision;
const CONFIRM_RESTART: NotConfirmed = (line, rpm) => deny(
  `The spindle was on before the tool change and the file does not start it again. Run starts it (${line} S${rpm}) before the job continues. Hands clear?`,
  'Confirm the spindle restart.');
const CONFIRM_START: NotConfirmed = () => deny('This job starts the spindle.', 'Confirm the spindle start.');

type SpindleBefore = Pick<NonNullable<JobState['toolChange']>, 'spindle' | 'speed' | 'restartsSpindle'>;

function appendSpindleSteps(steps: { line: string; intent: Intent }[], before: SpindleBefore, request: Extract<SessionIntent, { intent: 'resume' }>, notConfirmed: NotConfirmed): Decision | null {
  const { spindle, speed } = before;
  if (spindle === 'off' || before.restartsSpindle) return null;
  if (speed === null) return deny('The spindle was on, but its speed is not known.', 'Stop the job and restart it from a line that sets the speed.');
  if (request.spindleRestart !== true) return notConfirmed(spindle === 'cw' ? 'M3' : 'M4', speed);
  steps.push({ line: spindleLine(spindle, speed), intent: 'resume' });
  return null;
}

// Preserve immediate decisions for a short replay. A longer check restarts
// from the same immutable inputs in the runner. No transaction escapes.
function immediateTravel(s: SessionState) {
  const steps = resumeSteps(s);
  // Large files may answer immediately only when no replay is needed.
  const limit = s.job!.source.text.length > 1024 ? 1 : 24;
  for (let i = 0; i < limit; i++) {
    const step = steps.next();
    if (step.done) return step.value;
  }
  return null;
}
