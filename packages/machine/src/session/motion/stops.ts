import { needsFlush } from '../stopNotice.ts';
import { sameOwner } from '../jogFeed.ts';
import { holdExpired, phoneFeed } from '../holdDeadline.ts';
import { OVERLAYS, STOP_TEXT, type Decision } from '@synthetos/safety';
import { spindleTurnedOff } from '../breakpointSpindle.ts';
import { orphanStopAfter } from '../faultStop.ts';
import { queueModeReads } from '../modes.ts';
import { passSlowRead } from '../stopReads.ts';
import { afterHold, piecesLeft } from '../typedPieces.ts';
import type { LiftRun } from '../stopLift/types.ts';
import type { HoldReason, JobState, MotionCtx, SessionConfig, SessionIntent, SessionState } from '../types.ts';
import { type MotionTx } from './contract.ts';
import { clearUnsent, message, newCtx, queueLine, requestPoll, tick, writeRealtime } from './effects.ts';
import { ALLOWED, MOTION_LIMITS, STOPPABLE } from './limits.ts';
import { deny, motionCapable } from './model.ts';

/** True when a Stop job, Pause or Spindle off in this state is handled here instead of Phase 1's `!` alone. */
export function motionStopApplies(s: SessionState, config: SessionConfig, intent: SessionIntent['intent']): boolean {
  if (!motionCapable(s, config) || !STOPPABLE.has(s.base) || s.overlays.includes('LOST')) return false;
  if (!s.overlays.includes('ORPHANED_MOTION')) return true;
  // Never upgrade Pause or an unclassified session to a queue flush.
  // motionCapable already requires full control. The polled stop sequence
  // also needs a dialect with the completed hold code it verifies.
  const classifiedForFullStop = s.dialect?.hold[6] === 'HOLD';
  // Under a FAULT it is the way out (SAFETY §3 Exits), except after the faults that rule a flush out (faultStop.ts).
  const faultAllows = !s.overlays.includes('FAULT') || orphanStopAfter(s.fault?.cause);
  return intent !== 'feedhold' && faultAllows && classifiedForFullStop;
}

/** Something is moving or held, or may be: M5 would queue behind it, so Spindle off ends it like Stop job (§4.4). */
function offEndsMoves(s: SessionState): boolean {
  return s.motion !== null || s.overlays.includes('ORPHANED_MOTION') || (s.overlays.includes('FAULT') && orphanStopAfter(s.fault?.cause));
}

/** Starts the hold step of a stop or release (SAFETY §4.4 Phase 2 steps 1–3). */
export function beginHold(t: MotionTx, reason: HoldReason, at: number): void {
  const s = t.s;
  const stop = reason === 'stopJob';
  writeRealtime(t, 'feedhold', stop ? 'stopJob' : 'feedhold');
  // Discard unsent moves and their startup read. Only full polls can confirm a hold.
  const queue = t.s.queue.filter((q) => q.purpose !== 'motion' && !q.jogStart && !q.phoneCapacity);
  // OD-31: a typed move's pieces still waiting are counted back, so Resume queues them again.
  const current = s.motion === null ? newCtx(s, 'stop') : afterHold(s.motion, t.s.queue);
  const ctx = current.op === 'home' ? interruptHome(t, current, at) : current;
  // A refused Acknowledge spoke of the board before this stop.
  const { ackFaultRefused: _before, ...notices } = t.s.notices;
  t.set({
    queue,
    notices,
    motion: { ...ctx, ...(needsFlush(s) ? { lostAnswer: true } : {}),
      repeatPhoneStop: ctx.jog?.phone ? s.epoch : ctx.repeatPhoneStop,
      phase: 'hold', reason, jog: null, steps: [], confirmed: 0, deadline: at + MOTION_LIMITS.stopStepMs, holdPolls: 0 },
    ...(stop ? { base: 'STOPPING_JOB' as const } : {}),
  });
  // A stop with no motion of ours (a job's Stop job, a Stop job from idle) reads the units it puts back with its
  // closing G90 (§4.4 step 5), answered ahead of the polls that confirm the hold, so before any `%` (modes.ts).
  if (s.motion === null) queueModeReads(t, 'motion');
  passSlowRead(t, at);
  requestPoll(t);
  tick(t);
}

/**
 * Pause, Stop job, Spindle off and a hold jog's release in a motion session. Returns false when the
 * request is not handled here (the caller falls back to the Phase 1 `!`).
 */
export function onMotionStop(t: MotionTx, request: SessionIntent, at: number): boolean {
  if (!motionStopApplies(t.s, t.config, request.intent)) return false;
  stopPressed(t, request);
  const ctx = t.s.motion;
  if (ctx?.lift !== undefined && pressAfterLift(t, request, at, ctx)) return true;
  if (request.intent === 'feedhold') {
    return feedholdRequest(t, request, at, ctx);
  }
  if (request.intent === 'stopJob') {
    if (ctx !== null && ctx.reason === 'stopJob') writeRealtime(t, 'feedhold', 'stopJob');
    else beginHold(t, 'stopJob', at);
    return true;
  }
  // spindleOffNow (the reducer passes only the stop class here).
  if (offEndsMoves(t.s)) {
    if (ctx?.reason !== 'stopJob') beginHold(t, 'stopJob', at);
    return true;
  }
  const outputs = 'outputs' in request ? request.outputs : undefined;
  if (outputs !== 'coolant') {
    queueLine(t, 'M5', 'spindleOffNow');
    t.set({ job: spindleTurnedOff(t.s) });
  }
  if (outputs !== 'spindle') queueLine(t, 'M9', 'spindleOffNow');
  return true;
}

/** "Not sent" spoke of the press before this one. Letting go of a jog button is no press. */
function stopPressed(t: MotionTx, request: SessionIntent): void {
  if (!('release' in request)) clearUnsent(t);
}

/** Any press during the lift after Stop job: the whole stop again, at once. Pause leaves spindle and coolant alone. */
function stopLift(t: MotionTx, paused: boolean, at: number): void {
  beginHold(t, 'stopJob', at);
  t.set({ queue: t.s.queue.filter((q) => q.then !== 'lift') });
  const { lift, ...ctx } = t.s.motion as MotionCtx;
  t.set({ motion: paused ? { ...ctx, lift: { ...(lift as LiftRun), paused } } : ctx });
  const job = t.s.job as JobState;
  if (job.lift?.state === 'closed' && job.lift.why === 'lifting') t.set({ job: { ...job, lift: { state: 'closed', why: 'interrupted' } } });
}

/** Handled here during the lift only. Letting go of a jog button is no press. */
function pressAfterLift(t: MotionTx, request: SessionIntent, at: number, { lift: _over, ...ctx }: MotionCtx): boolean {
  const pause = request.intent === 'feedhold';
  if (ctx.phase === 'lift' && !('release' in request)) {
    stopLift(t, pause, at);
    return true;
  }
  // Stop job or Spindle off after a Pause that ended the lift: the closing lines turn both off again.
  if (!pause) t.set({ motion: ctx });
  return false;
}

function releaseApplies(ctx: MotionCtx | null, owner: Parameters<typeof sameOwner>[1]): boolean {
  return owner === undefined || sameOwner(ctx?.jog?.owner, owner);
}

function feedholdRequest(t: MotionTx, request: Extract<SessionIntent, { readonly intent: 'feedhold' }>, at: number, ctx: MotionCtx | null): boolean {
  if ('release' in request) {
    if (!releaseApplies(ctx, request.owner)) return true;
    if (ctx !== null && ctx.jog !== null && ctx.jog.remainingMm === null && ctx.phase === 'feed') beginHold(t, 'release', at); // a hold jog is fed until released
    return true;
  }
  if (ctx !== null && ctx.phase === 'homing') {
    // Pause during homing ends it (hold, then flush): a homing cycle is not resumed (amendment 2026-11-02).
    beginHold(t, 'homeAbort', at);
    return true;
  }
  // A typed move still being checked (H91) ends here too, so its line never goes out after a Pause.
  if (ctx !== null && (ctx.phase === 'feed' || ctx.phase === 'drain' || ctx.phase === 'check')) {
    // A hold jog runs only while the button is down: a paused one is over, like a released one (H50).
    beginHold(t, ctx.jog?.remainingMm === null ? 'release' : 'pause', at);
    return true;
  }
  return false; // nothing of ours is moving: `!` alone, as in Phase 1
}

export function onResume(t: MotionTx, at: number, s: SessionState): Decision {
  const ctx = s.motion;
  // A motion context exists only in a motion-capable session.
  if (ctx === null || ctx.phase !== 'held') return deny('Resume is only for a hold of motion this session sent.', 'Use Stop job to end it.');
  writeRealtime(t, 'resume', 'resume');
  // The base stays HELD until the first poll after `~`: the write gate checks `~` against the resume row
  // (HELD only) when the byte is written, after this transition.
  // OD-31: a typed move with pieces left goes on feeding them after the hold, as a job does.
  t.set({ motion: { ...ctx, phase: piecesLeft(ctx) ? 'feed' : 'drain', jog: null, confirmed: 0, deadline: null } });
  message(t, 'resumed', STOP_TEXT.resumed, at);
  requestPoll(t);
  tick(t);
  return ALLOWED;
}

// A stopped search can publish its programmed endpoint before (or without)
// any error. Do not trust a later position report as proof of homing.
export function interruptHome(t: MotionTx, ctx: MotionCtx, at: number): MotionCtx {
  const { position: _old, ...notices } = t.s.notices;
  const text = 'The machine is not homed: home again before relying on positions.';
  const failure = { kind: 'failed', text, at } as const;
  t.set({ live: { ...t.s.live, interruptedHome: ctx.axes!, home: 0 },
    notices: { ...notices, homedAxes: [], change: failure, motion: failure } });
  t.set({ overlays: OVERLAYS.filter(o => o === 'UNKNOWN' || t.s.overlays.includes(o)) });
  return { ...ctx, refusal: text, returnTo: 'CONNECTED_UNKNOWN' };
}

// An answer or a renewal can run ahead of an overdue timer. None may
// authorise another piece after the last accepted renewal has expired.
export function expireHold(t: MotionTx, at: number): boolean {
  const ctx = t.s.motion as MotionCtx;
  const jog = ctx.jog;
  if (jog === null || jog.remainingMm !== null || ctx.phase !== 'feed' || !holdExpired(t.s, jog, at)) return false;
  beginHold(t, 'keepalive', at);
  // The feed can become unconfirmed during a partial poll, before phonePoll runs.
  if (jog.phone && (at > jog.phone.due + 50 || (!jog.sent && phoneFeed(t.s) === null))) {
    t.set({ motion: { ...t.s.motion!, phoneRefusal: jog.sent ? 'late' : 'slowBoard', refusal: jog.sent ? 'Link slow. Lift and press again.' : 'Finish this on the computer.' } });
  }
  return true;
}
