import { phoneAnswer } from './phoneQueue.ts';
import { CLEAR_LINE, CLEAR_TEMP_OFFSET_LINE } from '../motionLines.ts';
import { onClearAnswered } from '../alarmRestore.ts';
import { motionRefusal } from '../limitHit.ts';
import { zeroNotTaken } from '../positionCount.ts';
import { onLiftAnswer } from '../stopLift/sequence.ts';
import type { MotionCtx, PendingRead } from '../types.ts';
import { type MotionTx } from './contract.ts';
import { changeNotice, message, readBack, requestPoll, setMotion, writeRealtime } from './effects.ts';
import { complete } from './endings.ts';
import { feeding, feedMore } from './jog.ts';
import { MOTION_LIMITS } from './limits.ts';
import { motionLinesSettled, returnBase } from './model.ts';
import { stopLineFailed } from './stopOutputs.ts';
import { beginHold } from './stops.ts';

function refusedBeforeStart(ctx: MotionCtx): boolean {
  return (ctx.op === 'change' && ctx.reason !== 'stopJob') || (ctx.op === 'home' && ctx.phase === 'homing');
}

// TinyG can consume ! in the RX interrupt while still idle, before parsing the
// first piece, or the lift after Stop job. The reducer consumes the matching answer once, before polling.
function repeatEarlyHold(t: MotionTx, entry: PendingRead, status: number): void {
  const ctx = t.s.motion;
  const first = (entry.firstJogPiece && entry.firstJogPiece === ctx?.firstJogPiece) || entry.intent === 'postStopLift';
  if (status === 0 && first && ctx?.phase === 'hold') {
    writeRealtime(t, 'feedhold', ctx.reason === 'stopJob' ? 'stopJob' : 'feedhold');
  }
}

/** A motion line was answered. A non-zero status ends the motion (the board refused it). */
export function onMotionAnswer(t: MotionTx, entry: PendingRead, status: number, at: number): void {
  const { line } = entry;
  repeatEarlyHold(t, entry, status);
  const ctx = t.s.motion;
  if (ctx?.phase === 'lift') {
    if (onLiftAnswer(t, line, status, at)) complete(t, at);
    return;
  }
  // OD-19: a Clear alarm answered with status 0 sends the G90 a noted alarm asks for (its answer is routed on its own
  // intent in the reducer, alarmRestore.ts).
  recordClear(t, line, status);
  noteCleared(t, line, status);
  onClearAnswered(t, line, status);
  if (retryableOffset(ctx, line, status)) {
    return retryOffset(t, ctx, line, at);
  }
  if (status !== 0) {
    const text = motionRefusal(t.s, line, status);
    // Once Stop job is pressed its sequence goes on to M5 and M9, whatever is refused.
    if (ctx !== null && refusedBeforeStart(ctx)) {
      return endRefused(t, ctx, text, at);
    }
    if (ctx === null) {
      message(t, 'refused', text, at);
    } else {
      setMotion(t, { refusal: ctx.refusal ?? text });
      stopLineFailed(t, entry, at);
      if (ctx.phase === 'feed' || ctx.phase === 'drain') beginHold(t, 'refused', at);
    }
  }
  continueAfterAnswer(t, status, at);
}

/** Nothing was started: end without a hold, and say why. */
function endRefused(t: MotionTx, ctx: MotionCtx, text: string, at: number): void {
  t.set({ motion: null, base: returnBase(ctx, t.s), queue: t.s.queue.filter((q) => q.purpose !== 'motion' && q.purpose !== 'poll') });
  t.cancel('motion');
  zeroNotTaken(t, ctx.before);
  // Nobody pressed the G92.1 after a stopped job: "G92 on" stays shown, and that is enough.
  if (!ctx.afterStop) changeNotice(t, 'refused', text, at);
  if (ctx.op === 'home') readBack(t, ['hom', 'home']);
  // The zero was refused, but the G92 before it is gone (clearFirst.ts).
  if (ctx.clearFirst === 'done') readBack(t, ['g92', 'ofs', 'pos']);
}

/** The G92.1 before a zero was taken: it is not written again with the zero (clearFirst.ts). */
function noteCleared(t: MotionTx, line: string | undefined, status: number): void {
  if (status === 0 && line === CLEAR_TEMP_OFFSET_LINE && t.s.motion?.clearFirst === 'due') setMotion(t, { clearFirst: 'done' });
}

function retryOffset(t: MotionTx, ctx: MotionCtx & { readonly attempts: number }, line: string | undefined, at: number): void {
  if (ctx.attempts < MOTION_LIMITS.offsetAttempts) {
    // A zero never goes out without the G92.1 before it: both are written again.
    if (ctx.clearFirst === 'due') t.set({ queue: t.s.queue.filter((q) => q.line !== ctx.line) });
    // Status 13 (buffer full) on an offset write: wait, then write the same line again (bug hunt 2026-11-02).
    t.emit({ kind: 'log', text: `offset: the controller refused ${String(line)} with status 13 (buffer full), attempt ${ctx.attempts} of ${MOTION_LIMITS.offsetAttempts}; writing it again in ${MOTION_LIMITS.offsetRetryMs} ms` });
    setMotion(t, { retryAt: at + MOTION_LIMITS.offsetRetryMs, confirmed: 0 });
    return;
  }
  t.emit({ kind: 'log', text: `offset: the controller refused ${String(line)} with status 13 (buffer full) ${ctx.attempts} times; not written` });
  const next = ctx.clearFirst === 'done' ? 'Try again in a moment.' : 'Nothing was changed: try again in a moment.';
  endRefused(t, ctx, `The controller refused ${String(line)} ${ctx.attempts} times (status 13, its buffer was full). ${next}`, at);
}

/** Not once Stop job is pressed: its zero is not written again, and giving it up must not end the stop. */
function retryableOffset(ctx: MotionCtx | null, line: string | undefined, status: number): ctx is MotionCtx & { readonly attempts: number } {
  if (status !== 13 || ctx === null || ctx.op !== 'change' || ctx.reason === 'stopJob' || ctx.attempts === undefined) return false;
  return ctx.line === line || (ctx.clearFirst === 'due' && line === CLEAR_TEMP_OFFSET_LINE);
}

function continueAfterAnswer(t: MotionTx, status: number, at: number): void {

  const now = t.s.motion;
  if (now?.jog?.phone) return phoneAnswer(t, at);
  // A piece was taken: top the planner up at once rather than waiting for the next poll (no stutter).
  if (status === 0 && now !== null && now.phase === 'feed' && (now.jog !== null || now.op === 'typed') && feeding(now)) feedMore(t, at);
  if (now !== null && now.phase === 'finish' && motionLinesSettled(t.s)) complete(t, at);
}

function recordClear(t: MotionTx, line: string | undefined, status: number): void {
  if (line === CLEAR_LINE && t.s.live.homeAlarm === 'clearing') {
    t.set({ live: { ...t.s.live, homeAlarm: status === 0 ? 'answered' : 'failed' } });
    // A search poll could still be ahead of the clear. Only a new poll
    // after the board accepted the clear can verify rest.
    if (status === 0) requestPoll(t);
  }
}
