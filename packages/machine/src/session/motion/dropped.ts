/**
 * The end of a press of the motion layer that lost a line (reducers/dropQueue.ts): one was dropped before it was
 * written, or one the rest waits behind got no answer. The press owns all its lines and later steps, so nothing more
 * of it is written: a move must never go out without the mode line before it (go to zero, R1; a jog, R2).
 *
 * Nothing written yet: it ends at once and says "not sent". Something written: no further move, and the press ends the
 * way a refused line ends it, so only its closing line goes out, once the board is at rest (SAFETY §4.5b).
 */
import type { Intent } from '@synthetos/safety';
import { ABSOLUTE_MM_LINE, UNITS_LINE } from '../motionLines.ts';
import { TYPED_TEXT, typedNotice } from '../typedNotice.ts';
import { afterHold, piecesLeft } from '../typedPieces.ts';
import { PLAIN_UNSENT, unsentText, type UnsentWords } from '../unanswered.ts';
import type { MotionCtx, PendingRead, TypedMoveCtx } from '../types.ts';
import type { MotionTx } from './contract.ts';
import { changeNotice, message, readBack, setMotion, tick } from './effects.ts';
import { complete } from './endings.ts';
import { onFollowUp } from './homing.ts';
import { motionLinesSettled, returnBase } from './model.ts';
import { offLineMissed, stopLineFailed } from './stopOutputs.ts';
import { beginHold } from './stops.ts';

/** The intents of the lines a motion context owns. An output, a clear or a job's line has its own owner. */
const OWNED: ReadonlySet<Intent | undefined> = new Set<Intent>(['jog', 'goToZero', 'home', 'setWorkZero', 'setMachinePosition', 'tempOffset', 'selectCoordSystem', 'typedMove']);

const NOT_VERIFIED = 'Position not verified.';

function owns(entry:PendingRead): boolean {
  return entry.purpose === 'motion' && OWNED.has(entry.intent);
}

/** The first line of the press is among the dropped ones, so nothing of it reached the board. */
function unsent(ctx: MotionCtx, dropped: readonly PendingRead[]): boolean {
  if (ctx.op === 'goToZero') return dropped.some((q) => q.line === ABSOLUTE_MM_LINE);
  if (ctx.op === 'jog') return dropped.some((q) => q.line === UNITS_LINE);
  if (ctx.op !== 'typed') return true; // a change and a homing are one line
  const typed = ctx.typed as TypedMoveCtx;
  return typed.raise.length > 0 ? !typed.raised && ctx.steps.length === typed.raise.length - 1 : typed.next === 1;
}

/** This press has more to send: steps, the rest of a typed move, or the rest of a jog (a held one always has). */
function hasMore(ctx: MotionCtx): boolean {
  if (ctx.op === 'typed') return ctx.steps.length > 0 || !(ctx.typed as TypedMoveCtx).raised || piecesLeft(ctx);
  return ctx.steps.length > 0 || (ctx.jog !== null && (ctx.jog.remainingMm ?? 1) > 1e-9);
}

/**
 * Lines were dropped, and `missed` (written) got no answer. Ends the press they belong to, if there is one. A line held
 * back as it was to be written is both.
 */
export function onMotionDropped(t: MotionTx, dropped: readonly PendingRead[], missed: PendingRead, at: number): void {
  endPress(t, dropped, missed, at);
  // Last: what may still be turning goes before how a move ended.
  offLineMissed(t, missed, at);
}

function endPress(t: MotionTx, dropped: readonly PendingRead[], missed: PendingRead, at: number): void {
  const ctx = t.s.motion;
  if (ctx === null) return;
  if (ctx.reason === 'stopJob') return stopLineMissed(t, ctx, missed, at);
  if (ctx.phase === 'readback') return homeUnread(t, at);
  if (ctx.phase === 'finish') {
    if (dropped.some(owns)) return closingDropped(t);
    // Written and not answered: it is not written twice. Whoever needs the board's modes next reads them first.
    return complete(t, at);
  }
  const lost = dropped.filter(owns);
  if (ctx.phase === 'hold' || ctx.phase === 'held') return heldBack(t, ctx, lost);
  if (lost.length > 0 && unsent(ctx, lost)) return endUnsent(t, ctx, at, unsentText(t.s, dropped, missed, wordsFor(ctx)));
  if (ctx.phase !== 'feed' && ctx.phase !== 'drain') return;
  if (lost.length === 0 && goesOn(t, ctx, missed)) return;
  setMotion(t, { steps: [], confirmed: 0, refusal: TYPED_TEXT.stopped });
  // Go to zero drains: the step it sent last may finish, and the closing line follows. A jog or a typed move is held,
  // as when the board refuses one of its pieces.
  if (ctx.op !== 'goToZero') beginHold(t, 'refused', at);
}

/** A zero or an offset is no move. */
function wordsFor(ctx: MotionCtx): UnsentWords {
  return ctx.op === 'change' ? PLAIN_UNSENT : TYPED_TEXT;
}

/** Nothing of the press was dropped. False when the unanswered line was one of its own and more of it would follow. */
function goesOn(t: MotionTx, ctx: MotionCtx, missed: PendingRead): boolean {
  if (!owns(missed)) return true;
  if (ctx.op === 'change') setMotion(t, { changeUnanswered: true }); // its read-back decides
  else if (hasMore(ctx)) return false;
  // Its last line: the move may have run or not. It ends at rest as usual, and is not called done.
  else setMotion(t, { refusal: NOT_VERIFIED });
  return true;
}

/**
 * Held or being held: its waiting lines went when the hold began, but the one about to be written was held back only
 * now. A typed move's piece is counted back, so Resume queues it again; another move did not finish. A change is one
 * line, so nothing of it was sent.
 */
function heldBack(t: MotionTx, ctx: MotionCtx, lost: readonly PendingRead[]): void {
  if (lost.length === 0) return;
  if (ctx.op === 'change') return setMotion(t, { refusal: PLAIN_UNSENT.notSent });
  const back = afterHold(ctx, lost);
  setMotion(t, back.typed?.next === ctx.typed?.next ? { refusal: TYPED_TEXT.stopped } : { typed: back.typed as TypedMoveCtx });
}

/** A closing line of a full stop got no answer. The rest still goes out; then it ends and says what is not known. */
function stopLineMissed(t: MotionTx, ctx: MotionCtx, missed: PendingRead, at: number): void {
  if (ctx.phase !== 'finish' || missed.intent !== 'stopJob') return;
  stopLineFailed(t, missed, at);
  if (motionLinesSettled(t.s)) complete(t, at);
}

/** The last read after a Home never comes: whether the axes are homed is not known, so Home did not succeed. */
function homeUnread(t: MotionTx, at: number): void {
  setMotion(t, { refusal: NOT_VERIFIED });
  onFollowUp(t, 'homed', at);
}

function endUnsent(t: MotionTx, ctx: MotionCtx, at: number, text: string): void {
  t.set({ motion: null, base: returnBase(ctx, t.s) });
  t.cancel('motion');
  if (ctx.op === 'typed') return typedNotice(t, { kind: 'refused', line: (ctx.typed as TypedMoveCtx).line, text, at });
  if (ctx.op === 'jog' || ctx.op === 'goToZero') return message(t, 'refused', text, at);
  changeNotice(t, 'refused', text, at);
  if (ctx.op === 'home') readBack(t, ['hom', 'home']);
}

/** The closing line of a press was dropped: it is queued again once the board answers and is still at rest. */
function closingDropped(t: MotionTx): void {
  setMotion(t, { phase: 'flush', confirmed: 0 }); // only the wait for rest of that phase: nothing is flushed
  tick(t);
}
