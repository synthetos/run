/**
 * The one lift to Safe Z after Stop job (SAFETY §4.4a Safe Z). It starts when the last closing answer of the stop is
 * in, and the job counts as stopped only when it has ended:
 *
 * rest (two polls) → read (LIFT_TOKENS) → prepare (`G90 G21`) → confirm (CONFIRM_TOKENS) → move (`G53 G0 Z…`) →
 * settle (two polls) → verify (position) → restore (inches only).
 *
 * Until the move is written, one doubt or `until` ends it and nothing moves. After that, one doubt starts the whole
 * stop again. Every function returns true when the lift has ended and the stop may be completed (motion/endings.ts).
 */
import { forgetHomed } from '../homedAxes.ts';
import { patchJob } from '../jobState.ts';
import { type MotionTx } from '../motion/contract.ts';
import { queueLine, requestPoll, setMotion, tick } from '../motion/effects.ts';
import { atRestPolled } from '../motion/model.ts';
import { beginHold } from '../motion/stops.ts';
import { ABSOLUTE_MM_LINE, restoreLine } from '../motionLines.ts';
import type { MotionCtx, PolledValues, SessionState } from '../types.ts';
import { CONFIRM_TOKENS, LIFT_TOKENS, RESTS, Z_UNSURE_MM, liftCheck, liftNow, machineAt } from './check.ts';
import { slept } from './doubt.ts';
import { liftWindowMs } from './eligibility.ts';
import type { LiftClosed, LiftMove, LiftRun } from './types.ts';

/** Added to the travel time of the lift. */
const MOVE_EXTRA_MS = 1000;
/** For the answer to the line that puts inches back. */
const RESTORE_MS = 1000;
const BEFORE_MOVE: ReadonlySet<LiftRun['step']> = new Set(['rest', 'read', 'prepare', 'confirm']);

const INCHES = restoreLine(0);

/** The closing lines of a stop are answered. False: this stop has no lift, and ends now. */
export function beginLift(t: MotionTx, at: number): boolean {
  const lift = t.s.job?.lift;
  if (lift?.state !== 'open') return false;
  const ctx = t.s.motion as MotionCtx;
  if (ctx.op !== 'stop' || ctx.refusal !== null || ctx.lostAnswer || t.s.overlays.length > 0 || t.s.xoff) {
    close(t, 'unavailable');
    return false;
  }
  setMotion(t, { phase: 'lift', confirmed: 0, deadline: null, lift: { step: 'rest', since: at, until: at + liftWindowMs(lift.bound.build) } });
  requestPoll(t); // the timer still runs (motion/endings.ts)
  return true;
}

/** One poll cycle was answered; null: not completely. */
export function onLiftPoll(t: MotionTx, p: PolledValues | null, at: number): boolean {
  const { step } = run(t);
  /* c8 ignore next -- defence in depth: no other step asks for a poll */
  if (step !== 'rest' && step !== 'settle') return false;
  if (step === 'rest' && !(p?.vel === 0 && p.hold === 0)) return end(t, 'unavailable', at);
  // Moves not yet out of the planner: ask again.
  const confirmed = p !== null && atRestPolled(t.s, p) ? (t.s.motion as MotionCtx).confirmed + 1 : 0;
  setMotion(t, { confirmed });
  if (confirmed < RESTS) requestPoll(t);
  else if (step === 'rest') read(t, 'read', LIFT_TOKENS);
  else read(t, 'verify', ['mpo']);
  return false;
}

/** One of the lift's own reads was answered, with any status. */
export function onLiftRead(t: MotionTx, at: number): boolean {
  const { step, since } = run(t);
  if (step === 'verify') return verify(t, at);
  /* c8 ignore next -- defence in depth: every read is answered or dropped before the next step */
  if (step !== 'read' && step !== 'confirm') return false;
  const refused = Object.entries(t.s.values).some(([k, v]) => v.at > since && v.status !== 0 && (LIFT_TOKENS as readonly string[]).includes(k));
  if (refused) return end(t, 'unavailable', at);
  if (t.s.queue.some((q) => q.then === 'lift')) return false;
  return step === 'read' ? prepare(t, at) : dispatch(t, at);
}

/** Every fact is in: put the board in millimetres and G90. */
function prepare(t: MotionTx, at: number): boolean {
  const check = liftCheck(t.s, run(t).since, (t.s.motion as MotionCtx).confirmed);
  if (check.kind !== 'lift') return end(t, check.kind, at);
  // The units to put back are the ones read just now.
  setMotion(t, { units: t.s.values['unit']?.value as number });
  setRun(t, { step: 'prepare', move: check });
  queueLine(t, ABSOLUTE_MM_LINE, 'postStopLift');
  return false;
}

/** The board has said again how it reads a line: check everything once more, and write the one move. */
function dispatch(t: MotionTx, at: number): boolean {
  const check = liftNow(t.s, run(t), (t.s.motion as MotionCtx).confirmed);
  if (inTime(t, at) && check.kind === 'lift') {
    // The chance is spent before the line leaves: nothing can write it a second time.
    close(t, 'lifting');
    setRun(t, { step: 'move', until: at + check.ms + MOVE_EXTRA_MS, move: check });
    queueLine(t, check.line, 'postStopLift');
    return false;
  }
  return end(t, 'unavailable', at);
}

/** The chance is still open, and neither it nor this program has run out of time. */
function inTime(t: MotionTx, at: number): boolean {
  const chance = t.s.job?.lift;
  return at < run(t).until && chance?.state === 'open' && !slept(chance, at);
}

/** A line was answered. A late answer to an earlier step's line says nothing about this one. */
export function onLiftAnswer(t: MotionTx, line: string | undefined, status: number, at: number): boolean {
  const { step, outcome } = run(t);
  if (line === undefined || !liftLineWritable(t.s, line)) return false;
  if (step === 'restore') return end(t, status === 0 ? outcome as LiftClosed : notRestored(t), at);
  if (step === 'move') {
    if (status !== 0) return failed(t, at);
    setRun(t, { step: 'settle' });
    setMotion(t, { confirmed: 0 });
    requestPoll(t);
    return false;
  }
  if (status !== 0 || !inTime(t, at)) return end(t, 'unavailable', at);
  setRun(t, { prepared: at });
  read(t, 'confirm', CONFIRM_TOKENS);
  return false;
}

/** The `motion` timer during a lift. */
export function onLiftTimer(t: MotionTx, at: number): boolean {
  const { step, until } = run(t);
  const early = BEFORE_MOVE.has(step);
  if (early && (at >= until || t.s.job?.lift?.state !== 'open')) return end(t, 'unavailable', at);
  if (at < until) {
    tick(t);
    return false;
  }
  return step === 'restore' ? end(t, notRestored(t), at) : failed(t, at);
}

/** No success is claimed while the board may still be in millimetres. */
function notRestored(t: MotionTx): LiftClosed {
  const { outcome } = run(t);
  return outcome === 'reached' ? 'notVerified' : outcome as LiftClosed;
}

/** False: a line of the lift still waiting is held back (writePolicy.ts). Before the move, a closed chance ends it too. */
export function liftStillOn({ motion, job, overlays }: SessionState): boolean {
  if (motion?.phase !== 'lift' || overlays.length > 0) return false;
  return motion.lift?.step !== 'prepare' || job?.lift?.state === 'open';
}

/** Whether `line` is the one of the lift's present step. The write gate asks too (modeWrites.ts). */
export function liftLineWritable(s: SessionState, line: string): boolean {
  const lift = s.motion?.lift;
  if (lift?.step === 'prepare') return line === ABSOLUTE_MM_LINE;
  if (lift?.step === 'move') return line === lift.move?.line;
  return lift?.step === 'restore' && line === INCHES;
}

const run = (t: MotionTx): LiftRun => (t.s.motion as MotionCtx).lift as LiftRun;

function setRun(t: MotionTx, patch: Partial<LiftRun>): void {
  setMotion(t, { lift: { ...run(t), ...patch } });
}

function read(t: MotionTx, step: LiftRun['step'], tokens: readonly string[]): void {
  setRun(t, { step });
  t.set({ queue: [...t.s.queue, ...tokens.map((token) => ({ token, purpose: 'seed' as const, then: 'lift' as const }))] });
}

/** Z is at the height, and no other axis has moved. Anything that is no number fails the comparison. */
function verify(t: MotionTx, at: number): boolean {
  const { before, target } = run(t).move as LiftMove;
  const now = machineAt(t.s);
  const there = Object.entries({ ...before, z: target }).every(([axis, want]) => Math.abs((now[axis] as number) - (want as number)) <= Z_UNSURE_MM);
  return there ? end(t, 'reached', at) : failed(t, at);
}

function close(t: MotionTx, why: LiftClosed): void {
  patchJob(t, { lift: { state: 'closed', why } });
}

/** The lift is over, with or without a move, and the board is at rest. Inches go back first. */
function end(t: MotionTx, why: LiftClosed, at: number): boolean {
  const { step } = run(t);
  dropWaiting(t);
  if (step !== 'rest' && step !== 'read' && step !== 'restore' && (t.s.motion as MotionCtx).units === 0) {
    setRun(t, { step: 'restore', until: at + RESTORE_MS, outcome: why });
    queueLine(t, INCHES, 'postStopLift');
    tick(t);
    return false;
  }
  // A press or a change that closed the chance has said why already.
  const lift = t.s.job?.lift;
  if (lift?.state === 'open' || (lift?.state === 'closed' && lift.why === 'lifting')) close(t, why);
  return true;
}

/** Written, but not proved: stop the machine again, and trust its position no longer. */
function failed(t: MotionTx, at: number): boolean {
  dropWaiting(t);
  close(t, 'notVerified');
  forgetHomed(t);
  beginHold(t, 'stopJob', at);
  return false;
}

function dropWaiting(t: MotionTx): void {
  t.set({ queue: t.s.queue.filter((q) => q.then !== 'lift' && q.intent !== 'postStopLift' && q.purpose !== 'poll') });
}
