import { phoneStart } from './phoneQueue.ts';
import { copyOwner, sameOwner } from '../jogFeed.ts';
import { rotaryAvailable } from '../homedAxes.ts';
import { holdPieceMm, unreadRates } from './jogSpeed.ts';
import { couldNotCheck, jogBudget, pastTravel, sized } from './jogTravel.ts';
import { beginHold, expireHold } from './stops.ts';
import { type Decision } from '@synthetos/safety';
import { queueModeReads } from '../modes.ts';
import {
  UNITS_LINE,
  jogLine,
  type MotionAxisLetter
} from '../motionLines.ts';
import { piecesLeft, takePiece } from '../typedPieces.ts';
import type { JogAxis, JogFeed, MotionCtx, SessionIntent, SessionState } from '../types.ts';
import { type MotionTx } from './contract.ts';
import { clearMotionNotice, newCtx, queueLine, requestPoll, setMotion, tick } from './effects.ts';
import { ALLOWED, JOG_AXES, LETTER, MOTION_LIMITS, TOOL_CHANGE_JOG_A } from './limits.ts';
import { deny, motionLinesSettled, precondition, validAxes } from './model.ts';

export function onJog(t: MotionTx, request: Extract<SessionIntent, { readonly intent: 'jog' }>, at: number, s: SessionState): Decision {
  if ('renew' in request) {
    return renewJog(t, s, at, request);
  }
  const pre = precondition(s);
  if (pre !== undefined) return pre;
  const { axes, distanceMm, feed, owner, holdId } = request;
  const until = deadline(request, at);
  if (distanceMm === null && until === null) return deny('No hold jog is running.', 'Nothing to do.');
  if (!validAxes(axes)) return deny('A jog names one or more of X, Y, Z and A, each + or −.', 'Choose an axis.');
  // Review N2 (2026-11-08): Resume returns X, Y and Z to where the job stopped, never A.
  if (s.job?.phase === 'toolChange' && axes.a !== undefined) return deny(TOOL_CHANGE_JOG_A, 'Jog X, Y or Z, or stop the job.');
  if (axes.a !== undefined && !rotaryAvailable(s)) return deny('Choose a machine on the Job page first.', 'Choose an axis.');
  if (invalidJogFeed(feed)) return deny(`Jog speed must be 1 to ${MOTION_LIMITS.maxFeed} mm/min.`, 'Choose another jog speed.');
  if (invalidJogDistance(distanceMm)) {
    return deny(`A jog step is 0.001 to ${MOTION_LIMITS.maxStepMm} mm.`, 'Choose another step.');
  }
  // OD (owner, 2026-11-09): a step is one move, so it runs smoothly instead of braking between pieces. A hold
  // jog keeps short pieces, so a lost release or link is bounded by the lookahead (H50, H54).
  // The pieces are sized from the speed the board runs them at, read first when it is not known.
  const pieceMm = distanceMm ?? holdPieceMm(s, axes, feed);
  const jog: JogFeed = { owner: copyOwner(owner), until: until ?? at, holdId, axes: { ...axes }, bounds: [], sent: 0, remainingMm: distanceMm, feed, pieceMm, renewedAt: at };
  return prepare(t, s, jog, at);
}

function prepare(t: MotionTx, s: SessionState, jog: JogFeed, at: number): Decision {
  if (typeof jog.owner === 'object') {
    const percent = phoneStart(s, jog);
    if (percent === null) return deny('Not available now.', '');
    return startJog(t, s, { ...jog, pieceMm: 0, phone: { percent, count: 0, due: Infinity, fullAt: at, end: at + 30000 } }, at);
  }
  return startJog(t, s, jog, at);
}

function startJog(t: MotionTx, s: SessionState, jog: JogFeed, at: number): Decision {
  const bounds = jogBudget(t, jog);
  if (typeof bounds === 'string') return deny(bounds, '');
  const unsized = jog.pieceMm === 0;
  const reason = unsized ? undefined : pastTravel(s, { ...jog, bounds });
  if (reason) return deny(reason, 'Choose another step.');
  t.set({ motion: { ...newCtx(s, 'jog'), jogOwner: typeof jog.owner === 'object' ? jog.owner : 'page', jog: { ...jog, bounds } }, base: 'JOGGING' });
  clearMotionNotice(t);
  // The board's own units and distance mode, answered before anything of the jog changes them (modes.ts).
  queueModeReads(t, 'motion');
  // After `unit`, so the units they are printed in are known. The first piece waits for them (sizePieces).
  if (unsized) t.set({ queue: [...t.s.queue, ...unreadRates(s, jog.axes).map((token) => ({ token, purpose: 'seed' as const, jogTravel: true }))] });
  // Millimetres first, on a line of its own that is answered before the first piece goes out (R2): the
  // board may be in inches (a job, another sender), and the firmware reads a piece's F before its G21.
  queueLine(t, UNITS_LINE, 'jog');
  if (!unsized) sendPiece(t);
  requestPoll(t);
  tick(t, at);
  return ALLOWED;
}

function deadline(request: Extract<SessionIntent, { intent: 'jog' }>, at: number): number | null {
  if (typeof request.owner !== 'object') return request.owner && request.holdId ? at + MOTION_LIMITS.keepAliveMs : null;
  const until = 'until' in request ? request.until : undefined;
  return until !== undefined && at < until && until <= at + 250 ? until : null;
}

function renewJog(t: MotionTx, s: SessionState, at: number, request: Extract<SessionIntent, { renew: true }>): Decision {
  const jog = s.motion?.jog;
  if (jog === null || jog === undefined || jog.remainingMm !== null || s.motion?.phase !== 'feed' || !sameOwner(jog.owner, request.owner) || jog.holdId !== request.holdId) return deny('No hold jog is running.', 'Nothing to do.');
  const until = deadline(request, at);
  if (expireHold(t, at) || until === null) return deny('No hold jog is running.', 'Nothing to do.');
  setMotion(t, { jog: { ...jog, until: Math.max(until, jog.until), renewedAt: at } });
  return ALLOWED;
}

function invalidJogFeed(feed: number): boolean { return typeof feed !== 'number' || !Number.isFinite(feed) || feed < 1 || feed > MOTION_LIMITS.maxFeed; }

function invalidJogDistance(distanceMm: number | null): boolean { return distanceMm !== null && (typeof distanceMm !== 'number' || !Number.isFinite(distanceMm) || distanceMm < 0.001 || distanceMm > MOTION_LIMITS.maxStepMm); }

/** Sends the next jog piece when fewer than the lookahead are believed queued and nothing is being written. */
export function feedMore(t: MotionTx, at: number): void {
  if (expireHold(t, at) || t.s.queue.some(q => q.jogStart)) return;
  const ctx = t.s.motion as MotionCtx;
  if (ctx.queued < MOTION_LIMITS.lookahead && motionLinesSettled(t.s)) {
    if (ctx.op === 'typed') sendTypedPiece(t);
    else {
      const refusal = sizePieces(t, ctx.jog as JogFeed) ?? pastTravel(t.s, t.s.motion?.jog as JogFeed);
      if (refusal) {
        beginHold(t, 'release', at);
        setMotion(t, { refusal });
      } else sendPiece(t);
    }
  }
}

/** A hold jog that waited for its rates: they are answered now (its `G21` went out after them). Returns why it cannot go on. */
function sizePieces(t: MotionTx, jog: JogFeed): string | undefined {
  if (jog.pieceMm !== 0) return undefined;
  const pieceMm = holdPieceMm(t.s, jog.axes, jog.feed);
  if (pieceMm === 0) return couldNotCheck(unreadRates(t.s, jog.axes)[0] as JogAxis);
  setMotion(t, { jog: sized(jog, pieceMm) });
  return undefined;
}

/** OD-31: queues the next piece of a typed move, counted in the planner like a jog piece. */
export function sendTypedPiece(t: MotionTx): void {
  const ctx = t.s.motion as MotionCtx;
  const { line, typed } = takePiece(ctx);
  queueLine(t, line, 'typedMove');
  setMotion(t, { typed, queued: ctx.queued + 1 });
}

/** More to feed: a jog's distance (or a hold jog), or a typed move's pieces (OD-31). */
export function feeding(ctx: MotionCtx): boolean {
  return ctx.op === 'typed' ? piecesLeft(ctx) : moreToFeed(ctx.jog as JogFeed);
}

function moreToFeed(jog: JogFeed): boolean {
  return jog.remainingMm === null || jog.remainingMm > 1e-9;
}

function sendPiece(t: MotionTx): void {
  const ctx = t.s.motion as MotionCtx;
  const jog = ctx.jog as JogFeed;
  const d = jog.remainingMm === null ? jog.pieceMm : Math.min(jog.pieceMm, jog.remainingMm);
  const move: Partial<Record<MotionAxisLetter, number>> = {};
  for (const axis of JOG_AXES) {
    const sign = jog.axes[axis];
    if (sign !== undefined) move[LETTER[axis]] = sign * d;
  }
  const first = jog.sent === 0 && ctx.jogOwner === 'page' && t.s.dialect?.id === 'tinyg-en' ? {} : undefined;
  queueLine(t, jogLine(move, jog.feed), 'jog', first ? { firstJogPiece: first } : {});
  // EN commits a lone first block with zero exit speed after 50 ms. Check capacity before
  // its successor, then resume complete polls. Never change the step or phone queues.
  if (first) setMotion(t, { firstJogPiece: first });
  if (first && jog.remainingMm === null) {
    t.set({ queue: [...t.s.queue, { purpose: 'poll', token: 'qr', jogStart: true }] });
  }
  setMotion(t, { jog: { ...jog, sent: jog.sent + 1, remainingMm: jog.remainingMm === null ? null : Math.max(0, jog.remainingMm - d) }, queued: ctx.queued + 1 });
}
