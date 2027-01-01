import { beginReceipt, failReceipt } from '../changeReceipt.ts';
import { OVERLAYS, STOP_TEXT } from '@synthetos/safety';
import { noteSetByHand } from '../homedAxes.ts';
import { jobActive, jobStopped } from '../jobState.ts';
import {
  CLEAR_TEMP_OFFSET_LINE,
  restoreLine
} from '../motionLines.ts';
import { unanswered } from '../stopNotice.ts';
import { OUTPUTS_MAY_BE_ON } from '../outputsDropped.ts';
import { beginLift } from '../stopLift/sequence.ts';
import { giveUpPolls } from '../stopReads.ts';
import { noteZeroed } from '../toolZero.ts';
import { offsetToken, zeroedSystem } from '../toolZeroBoard.ts';
import { typedEnded } from '../typedNotice.ts';
import { raiseRestore } from '../typedPieces.ts';
import type { ChangeExpectation, ChangeReceipt } from '../readTypes.ts';
import type { ChangeKind, JogAxis, MotionCtx } from '../types.ts';
import { setByHand } from '../positionCount.ts';
import { forgetWorkZeros } from '../workZeros.ts';
import { clearsAfterStop, temporary } from './clearFirst.ts';
import { type MotionTx } from './contract.ts';
import { changeNotice, dropPolls, message, queueLine, readBack, setMotion, startChange } from './effects.ts';
import { activeSystem, axisNames, returnBase } from './model.ts';

function closingLines(ctx: MotionCtx, stop: boolean): readonly string[] {
  const lines = stop && !ctx.lift?.paused ? ['M5', 'M9'] : [];
  // A jog used G21 G91 and go to zero G90 G21 (R1, R2): put back the units read before them (modes.ts). A jog, go to
  // zero and a Stop job end in absolute distance (§4.4, §4.5b; go to zero since OD-19, 2026-11-08); only a jog during
  // a job's tool change puts back the job's own distance mode (Phase 3, H74). A mode that was not read is not put back.
  const dist = ctx.op === 'jog' && ctx.returnTo === 'PROGRAM_PAUSED' && !stop ? ctx.dist : 0;
  if (ctx.op === 'jog' || ctx.op === 'goToZero' || stop) lines.push(restoreLine(ctx.units, dist));
  // OD-31: a typed move's raise that did not finish puts the board's own modes back (a typed G91 or G20 stays).
  else lines.push(...raiseRestore(ctx));
  return lines;
}

/** Queues the closing lines (SAFETY §4.4 Phase 2 step 5, §4.5b). */
export function finish(t: MotionTx, at: number): void {
  const ctx = t.s.motion as MotionCtx;
  const stop = ctx.reason === 'stopJob';
  const lines = closingLines(ctx, stop);
  setMotion(t, { phase: 'finish', confirmed: 0, deadline: null });
  // Phase 3: the hold and the flush are confirmed, so every job line the board still had is gone (`%` dropped its
  // line buffers) and every one it ran has been answered: none is owed any more, and M5's answer is M5's.
  if (stop) {
    t.set({ expected: t.s.expected.filter((e) => e.purpose !== 'job') });
    dropPolls(t);
    giveUpPolls(t);
  }
  for (const line of lines) queueLine(t, line, stop || ctx.lostAnswer ? 'stopJob' : ctx.op === 'goToZero' ? 'goToZero' : 'jog');
  // The lift must know that this program never stood still since the press (stopLift/doubt.ts).
  if (t.s.job?.lift?.state !== 'open') t.cancel('motion');
  if (lines.length === 0) complete(t, at);
}

/** The read-back of each change (amendment 2026-11-02): what it changed, read once. */
const CHANGE_READBACK: Readonly<Record<ChangeKind, (ctx: MotionCtx) => readonly string[]>> = {
  // At a tool change also the G92 in force, which the file may have set: Resume checks with it (jobTravel.ts).
  // And when the zero took a G92 off first (clearFirst.ts).
  setZero: (ctx) => [...(ctx.returnTo === 'PROGRAM_PAUSED' || ctx.clearFirst ? ['g92'] : []), offsetToken(zeroedSystem(ctx.line as string)), 'ofs', 'pos'],
  setPosition: () => ['mpo', 'pos', 'hom', 'ofs', 'home'],
  tempOffset: () => ['g92', 'ofs', 'pos'],
  clearTempOffset: () => ['g92', 'ofs', 'pos'],
  selectCoord: () => ['coor', 'ofs', 'pos', 'g54', 'g55', 'g56', 'g57', 'g58', 'g59'],
};

/** What the read-back holds when a change reached the board. G28.3 moves the machine zero, which no read tells from the old one. */
const CHANGE_SHOWS: Readonly<Record<ChangeKind, (ctx: MotionCtx) => ChangeExpectation | null>> = {
  setZero: (ctx) => ({ token: 'pos', axes: ctx.axes as readonly JogAxis[], value: 0, ...(ctx.clearFirst ? { and: { token: 'g92', value: 0 } } : {}) }),
  setPosition: () => null,
  tempOffset: (ctx) => ({ token: 'pos', axes: ctx.axes as readonly JogAxis[], value: 0 }),
  clearTempOffset: () => ({ token: 'g92', value: 0 }),
  selectCoord: (ctx) => ({ token: 'coor', value: Number((ctx.line as string).slice(1)) - 53 }), // G54 is 1
};

const CHANGE_DONE: Readonly<Record<ChangeKind, (axes: string) => string>> = {
  setZero: (axes) => `Work zero set for ${axes} (saved on the controller); offsets read back.`,
  setPosition: (axes) => `Machine position set to 0 here for ${axes} (G28.3); position read back.`,
  tempOffset: (axes) => `Temporary offset set: ${axes} read 0 here (G92, not saved).`,
  clearTempOffset: () => 'Temporary offset cleared (G92.1).',
  selectCoord: () => 'Work coordinate system changed; offsets read back.',
};

/** A zero that took a G92 off says so: with one axis zeroed, the work position of the others changes too. */
function doneText(ctx: MotionCtx): string {
  const own = CHANGE_DONE[ctx.change as ChangeKind](axisNames(ctx.axes as readonly JogAxis[]));
  return ctx.clearFirst && temporary(ctx.temporaryBefore) ? `${CHANGE_DONE.clearTempOffset('')} ${own}` : own;
}

export function complete(t: MotionTx, at: number): void {
  if (beginLift(t, at)) return;
  const ctx = t.s.motion as MotionCtx;
  const changed = mayHaveChanged(ctx);
  if (changed && ctx.change === 'setPosition') setHere(t, ctx.axes as readonly JogAxis[]);
  t.set({ motion: null, base: returnBase(ctx, t.s) });
  t.cancel('motion');
  // Nobody pressed it, so nothing is reported. The reads after a job show whether the G92 is off (jobOffsets.ts).
  if (ctx.afterStop) readBack(t, ['pos']);
  else if (changed) changeEnded(t, ctx, at);
  if (ctx.op === 'home') {
    // Homing ended by Pause, Stop job or a refusal: the machine is not homed. Read the homing state back.
    readBack(t, ['hom', 'pos', 'home']);
    if (ctx.reason === 'homeAbort') changeNotice(t, 'failed', 'Homing stopped by Pause. The machine is not homed: home again before relying on positions.', at);
  }
  // Unlike a jog, these moves have no per-axis completion evidence.
  if (ctx.op === 'goToZero' || ctx.op === 'typed') {
    const { xyzAt: _beforeMove, ...live } = t.s.live;
    t.set({ live });
  }
  if (ctx.op === 'typed') typedEnded(t, ctx, at);
  if (ctx.lostAnswer) {
    clearRetriedWarning(t, ctx, at);
    return;
  }
  if (ctx.reason === 'stopJob') stopEnded(t, ctx, at);
  else if (ctx.reason === 'keepalive') message(t, 'failed', 'Jog stopped: the button was let go, or the page lost touch with it.', at);
  else if (ctx.refusal !== null) message(t, 'refused', ctx.refusal, at);
}

/**
 * Pause, Stop job or Spindle off ended the change: whether its line reached the board is not known, so only the
 * read-back can show that it did.
 */
function changeStopped(ctx: MotionCtx): boolean {
  return ctx.reason === 'pause' || ctx.reason === 'stopJob';
}

/** A change that was sent and not refused, or that a stop ended. */
function mayHaveChanged(ctx: MotionCtx): boolean {
  return ctx.op === 'change' && (changeStopped(ctx) || (ctx.reason === null && ctx.refusal === null));
}

/** The stop has every answer it waits for and nothing is wrong: reads may follow it. */
function stopAnswered(t: MotionTx, ctx: MotionCtx): boolean {
  return !ctx.lostAnswer && !ctx.outputsUnconfirmed && !t.s.overlays.includes('FAULT');
}

/** A G28.3 went out, or may have: no homing and no zero of these axes counts from before it. */
function setHere(t: MotionTx, axes: readonly JogAxis[]): void {
  noteSetByHand(t, axes);
  setByHand(t, axes);
  forgetWorkZeros(t, axes);
}

/** A G28.3 that the board answered. After a stop the read-back alone does not say that its step counts were taken. */
function positioned({ change, axes, reason, changeUnanswered }: MotionCtx): Pick<ChangeReceipt, 'positioned'> {
  return change === 'setPosition' && reason === null && !changeUnanswered ? { positioned: axes as readonly JogAxis[] } : {};
}

/** The change was sent and not refused, or may have been sent: read back what it changed. */
function changeEnded(t: MotionTx, ctx: MotionCtx, at: number): void {
  const change = ctx.change as ChangeKind;
  const axes = ctx.axes as readonly JogAxis[];
  const stopped = changeStopped(ctx);
  const tokens = CHANGE_READBACK[change](ctx);
  const system = change === 'setZero' ? zeroedSystem(ctx.line as string) : null;
  // The reported position and `ofs` show a zero in the active system only (another one: at a tool change, toolZero.ts).
  const elsewhere = system !== null && system !== activeSystem(t.s);
  if (system !== null) noteZeroed(t, system);
  const receipt = beginReceipt(t, tokens, doneText(ctx), at);
  if (stopped && !stopAnswered(t, ctx)) return failReceipt(t, receipt, at);
  readBack(t, tokens, change === 'setPosition' ? 'positionSet' : undefined, {
    ...receipt, settingTemporary: change === 'tempOffset', temporaryBefore: ctx.temporaryBefore,
    ...positioned(ctx),
    ...(system === null ? {} : { zeroed: { system, axes } }),
    ...(system !== null && !elsewhere ? { settingWorkZero: { system, axes } } : {}),
    ...(ctx.changeUnanswered || stopped || ctx.clearFirst ?{ expected: elsewhere ? null : CHANGE_SHOWS[change](ctx) } : {}),
  });
}

function stopEnded(t: MotionTx, ctx: MotionCtx, at: number): void {
  const released = releaseOrphan(t, ctx, at);
  if (ctx.outputsUnconfirmed) {
    if (released) t.set({ notices: { ...t.s.notices, motion: { kind: 'failed', text: OUTPUTS_MAY_BE_ON, at, outputsPending: true } } });
    return jobStopped(t, at, OUTPUTS_MAY_BE_ON);
  }
  if (!released) return;
  const ended = jobActive(t.s);
  jobStopped(t, at);
  // A change of its own, once the stop is over: whatever becomes of it, the stop stays a good one.
  if (ended && clearsAfterStop(t.s)) {
    startChange(t, 'clearTempOffset', CLEAR_TEMP_OFFSET_LINE, 'tempOffset');
    setMotion(t, { afterStop: true });
  }
  message(t, 'stopped', STOP_TEXT.stopped, at);
}

// Only the local stop sequence can retire the warning. The hold or flush
// cycle verified rest and an empty planner before queuing the closing lines.
function releaseOrphan(t: MotionTx, ctx: MotionCtx, at: number): boolean {
  if (ctx.op !== 'stop' || !t.s.overlays.includes('ORPHANED_MOTION')) return true;
  const pending = ctx.outputsUnconfirmed ? OUTPUTS_MAY_BE_ON : ctx.refusal;
  if (pending !== null) {
    t.set({ notices: { ...t.s.notices, motion: { kind: 'failed', text: pending, at, outputsPending: true } } });
    return false;
  }
  const { position: _position, ...notices } = t.s.notices;
  const overlays = OVERLAYS.filter(o => o !== 'ORPHANED_MOTION' && (o === 'UNKNOWN' || t.s.overlays.includes(o)));
  t.set({ base: 'CONNECTED_UNKNOWN', overlays, notices: { ...notices, homedAxes: [] } });
  return true;
}

function clearRetriedWarning(t: MotionTx, ctx: MotionCtx, at: number): void {
  // A successful retry clears the earlier output warning, never the latched fault.
  if (ctx.reason === 'stopJob' && !ctx.outputsUnconfirmed && !ctx.refusal && t.s.notices.motion?.outputWarning) {
    t.set({ notices: { ...t.s.notices, adviseEstop: false } });
    message(t, 'failed', unanswered, at);
  }
}
