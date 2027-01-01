import { confirmedStopNotice } from '../stopNotice.ts';
import { PAUSED_AT_REST, STOP_TEXT } from '@synthetos/safety';
import { forgetJobLines, jobFlagFlushed } from '../jobState.ts';
import { type MotionTx, type PollContext } from './contract.ts';
import { dropPolls, message, requestPoll, setMotion, writeRealtime } from './effects.ts';
import { finish } from './endings.ts';
import { MOTION_LIMITS } from './limits.ts';
import { atRestPolled, heldPolled, motionLinesSettled, planner } from './model.ts';

export function pollHold(t: MotionTx, at: number, { ctx, s, p, confirm }: PollContext): void {
  const held = heldPolled(s, p);
  // `!` is ignored while nothing moves (a line still being parsed, the planner's start-up): if the board is
  // moving with no hold in progress, send it again (SAFETY §4.4 Pause step 6).
  // The first cycle may have been asked before the `!` was written, so only later cycles count.
  if (ctx.holdPolls > 0 && p.hold === 0 && p.vel !== 0) writeRealtime(t, 'feedhold', ctx.reason === 'stopJob' ? 'stopJob' : 'feedhold');
  setMotion(t, { holdPolls: ctx.holdPolls + 1 });
  const confirmed = confirm((held || atRestPolled(s, p)) && motionLinesSettled(s));
  if (confirmed < MOTION_LIMITS.confirmations) {
    setMotion(t, { confirmed });
    requestPoll(t);
    return;
  }
  if (ctx.lostAnswer) confirmedStopNotice(t, at);
  if (ctx.reason === 'pause') {
    pause(t, ctx, held, at);
    return;
  }
  if (ctx.lostAnswer || held || p.qr !== planner(s)) {
    writeRealtime(t, 'flush', ctx.reason === 'stopJob' ? 'stopJob' : 'feedhold');
    // `%` drops the board's line buffers: job lines still owed may never be answered (Phase 3).
    forgetJobLines(t);
    if (ctx.reason === 'stopJob') jobFlagFlushed(t);
    setMotion(t, { phase: 'flush', confirmed: 0, deadline: at + MOTION_LIMITS.stopStepMs });
    // Only cycles asked for after the `%` show that it emptied the queue.
    dropPolls(t);
    requestPoll(t);
    return;
  }
  finish(t, at);
  return;
}

function pause(t: MotionTx, ctx: PollContext['ctx'], held: boolean, at: number): void {
  if (held || ctx.lostAnswer) {
    setMotion(t, { phase: 'held', confirmed: 0, deadline: null });
    t.set({ base: 'HELD' });
    t.cancel('motion');
    if (!ctx.lostAnswer) message(t, 'paused', STOP_TEXT.paused, at);
  } else {
    // A change or a typed line went out before the Pause: only its read-back can say what it did.
    message(t, 'paused', ctx.op === 'change' || ctx.op === 'typed' ? PAUSED_AT_REST : STOP_TEXT.pausedIdle, at);
    finish(t, at);
  }
}

export function pollFlush(t: MotionTx, at: number, { ctx, s, p, confirm }: PollContext): void {
  const clear = ctx.lostAnswer || s.overlays.includes('ORPHANED_MOTION') ? atRestPolled(s, p) : p.hold === 0 && p.qr === planner(s);
  const confirmed = confirm(clear && motionLinesSettled(s));
  if (confirmed < MOTION_LIMITS.confirmations) {
    setMotion(t, { confirmed });
    requestPoll(t);
    return;
  }
  confirmedStopNotice(t, at);
  // % discards buffered input. Two complete rest polls on ordered serial
  // put every possible pre-flush answer behind us. A fabricated empty
  // reply after this barrier cannot be distinguished from M5 at jv 3.
  // onPollAnswered already retired the late G-code lines, including both
  // phone pieces. Only this post-flush confirmation clears the fault barrier.
  t.set({ unflushedLossEpoch: undefined });
  t.set({ dwellWait: null }); // two polls confirm the requested flush; its timer is cancelled
  finish(t, at);
  return;
}
