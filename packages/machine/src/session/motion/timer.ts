import { invalidateStop } from '../stopNotice.ts';
import { FAILED_HOME_ADVICE } from '@synthetos/safety';
import { onLiftTimer } from '../stopLift/sequence.ts';
import { passSlowRead } from '../stopReads.ts';
import { typedCheckTimedOut } from '../typedNotice.ts';
import type { MotionCtx } from '../types.ts';
import { type MotionDeps, type MotionTx } from './contract.ts';
import { message, queueChange, requestPoll, setMotion, tick } from './effects.ts';
import { complete } from './endings.ts';
import { MOTION_LIMITS } from './limits.ts';
import { returnBase } from './model.ts';
import { expireHold } from './stops.ts';

function stopDetail(t: MotionTx, ctx: MotionCtx, failure: string): string {
  const seconds = MOTION_LIMITS.stopStepMs / 1000;
  if (ctx.phase !== 'hold') return `the controller did not report an empty queue after the flush within ${seconds} s`;
  t.emit({ kind: 'log', text: `No completed hold within ${seconds} s (last hold ${String(t.s.live.hold)}).` });
  const { stat, hold, vel } = t.s.live;
  if (ctx.op === 'home' && stat === 5 && hold === 0 && vel === 0) {
    return failure + ' ' + FAILED_HOME_ADVICE;
  }
  return failure;
}

/** The `motion` timer: keep-alive, deadlines, and the next poll. */
export function onMotionTimer(t: MotionTx, deps: MotionDeps, at: number): void {
  // Armed only while a motion is in a polling phase: complete, abandon, held and finish cancel it
  // (finish not while a lift may follow).
  const ctx = t.s.motion as MotionCtx;
  if (stopExpired(ctx, at)) {
    failExpiredStop(t, deps, ctx, at);
    return;
  }
  if (ctx.phase === 'finish') return tick(t); // kept only for the lift that may follow
  if (ctx.phase === 'lift') {
    if (onLiftTimer(t, at)) complete(t, at);
    return;
  }
  if (ctx.phase === 'check') {
    // A typed move's check reads were not all answered in time (H91): nothing was sent.
    t.set({ motion: null, base: returnBase(ctx, t.s) });
    typedCheckTimedOut(t, ctx, at);
    return;
  }
  if (ctx.retryAt !== undefined && ctx.retryAt !== null && at >= ctx.retryAt && ctx.line !== undefined) {
    setMotion(t, { retryAt: null, attempts: (ctx.attempts as number) + 1, confirmed: 0 });
    queueChange(t, ctx.line,ctx.change === 'setZero' ? 'setWorkZero' : 'selectCoordSystem');
    requestPoll(t);
    tick(t);
    return;
  }
  if (ctx.phase === 'homing') {
    // The fallback check: a pushed report may have been missed (only one is pending at a time).
    requestPoll(t);
    t.arm('motion', MOTION_LIMITS.homingCheckMs);
    return;
  }
  if (expireHold(t, at)) return;
  passSlowRead(t, at);
  if (!ctx.jog?.phone) requestPoll(t);
  tick(t, at);
}

function stopExpired(ctx: MotionCtx, at: number): boolean { return (ctx.phase === 'hold' || ctx.phase === 'flush') && ctx.deadline !== null && at > ctx.deadline; }

function failExpiredStop(t: MotionTx, deps: MotionDeps, ctx: MotionCtx, at: number): void {
  t.set({ motion: null, base: returnBase(ctx, t.s), queue: t.s.queue.filter((q) => q.purpose !== 'motion' && q.purpose !== 'poll') });
  const failure = 'Stop not confirmed: use your E-stop.';
  if (ctx.lostAnswer) invalidateStop(t);
  else message(t, 'failed', failure, at);
  // A partial hold (for example EN 4) is an answer but not a completed hold.
  const detail = stopDetail(t, ctx, failure);
  deps.fault(t, 'stopNotConfirmed', 'integrity', detail, at);
}
