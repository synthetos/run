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
import { TYPED_TEXT, typedCheckTimedOut } from '../typedNotice.ts';
import type { MotionCtx, PendingRead, TypedMoveCtx } from '../types.ts';
import type { MotionTx } from './contract.ts';
import { changeNotice, message, readBack, setMotion, tick } from './effects.ts';
import { complete } from './endings.ts';
import { onFollowUp } from './homing.ts';
import { motionLinesSettled, returnBase } from './model.ts';
import { beginHold } from './stops.ts';

/** The intents of the lines a motion context owns. An output, a clear or a job's line has its own owner. */
const OWNED: ReadonlySet<Intent | undefined> = new Set<Intent>(['jog', 'goToZero', 'home', 'setWorkZero', 'setMachinePosition', 'tempOffset', 'selectCoordSystem', 'typedMove']);

function owns(entry: PendingRead): boolean {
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

/** Lines of this press still wait for the answer to `line`: its mode line, or a step before the next one. */
function waitsFor(ctx: MotionCtx, line: PendingRead): boolean {
  return line.line === UNITS_LINE || ctx.steps.length > 0 || (ctx.op === 'typed' && !(ctx.typed as TypedMoveCtx).raised);
}

/** Lines were dropped, and `missed` (written) got no answer. Ends the press they belong to, if there is one. */
export function onMotionDropped(t: MotionTx, dropped: readonly PendingRead[], missed: PendingRead, at: number): void {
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
  if (lost.length > 0 && unsent(ctx, lost)) return endUnsent(t, ctx, at);
  // Held or being held: its waiting lines went when the hold began.
  if (ctx.phase !== 'feed' && ctx.phase !== 'drain') return;
  if (lost.length === 0 && !(owns(missed) && waitsFor(ctx, missed))) return;
  setMotion(t, { steps: [], confirmed: 0, refusal: TYPED_TEXT.stopped });
  // Go to zero drains: the step it sent last may finish, and the closing line follows. A jog or a typed move is held,
  // as when the board refuses one of its pieces.
  if (ctx.op !== 'goToZero') beginHold(t, 'refused', at);
}

/** A closing line of a full stop got no answer. The rest still goes out; then it ends and says what is not known. */
function stopLineMissed(t: MotionTx, ctx: MotionCtx, missed: PendingRead, at: number): void {
  if (ctx.phase !== 'finish' || missed.intent !== 'stopJob') return;
  if (missed.line === 'M5' || missed.line === 'M9') setMotion(t, { outputsUnconfirmed: true });
  if (motionLinesSettled(t.s)) complete(t, at);
}

/** The last read after a Home never comes: whether the axes are homed is not known, so Home did not succeed. */
function homeUnread(t: MotionTx, at: number): void {
  setMotion(t, { refusal: 'Position not verified.' });
  onFollowUp(t, 'homed', at);
}

function endUnsent(t: MotionTx, ctx: MotionCtx, at: number): void {
  t.set({ motion: null, base: returnBase(ctx, t.s) });
  t.cancel('motion');
  if (ctx.op === 'typed') return typedCheckTimedOut(t, ctx, at);
  if (ctx.op === 'jog' || ctx.op === 'goToZero') return message(t, 'refused', TYPED_TEXT.noAnswer, at);
  changeNotice(t, 'refused', TYPED_TEXT.noAnswer, at);
  if (ctx.op === 'home') readBack(t, ['hom', 'home']);
}

/** The closing line of a press was dropped: it is queued again once the board answers and is still at rest. */
function closingDropped(t: MotionTx): void {
  setMotion(t, { phase: 'flush', confirmed: 0 }); // only the wait for rest of that phase: nothing is flushed
  tick(t);
}
