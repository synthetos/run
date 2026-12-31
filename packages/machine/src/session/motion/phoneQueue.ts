import { overrideView } from '../overrides/model.ts';
import { jogLine, type MotionAxisLetter } from '../motionLines.ts';
import type { JogFeed, SessionState } from '../types.ts';
import type { MotionTx } from './contract.ts';
import { queueLine, requestPoll, setMotion } from './effects.ts';
import { axisRate } from './jogSpeed.ts';
import { pastTravel, sized } from './jogTravel.ts';
import { JOG_AXES, LETTER } from './limits.ts';
import { atRestPolled, completedPoll, machineClass, planner } from './model.ts';
import { beginHold, expireHold } from './stops.ts';

export function phoneStart(s: SessionState, jog: JogFeed): boolean {
  const { axes, feed } = jog;
  return s.dialect?.id === 'tinyg-en' && jog.remainingMm === null && Number.isInteger(feed) &&
    feed <= 500 && !axes.a && (!axes.z || (!axes.x && !axes.y));
}

// Round down to the wire's 0.0001 mm grid, including both legs of a diagonal.
export function phonePiece(speed: number, percent: number, dimensions: number): number {
  return Math.floor(speed * percent / (12 * Math.sqrt(dimensions))) / 10000;
}

function distance(s: SessionState, jog: JogFeed): number {
  let speed = jog.feed;
  for (const axis of JOG_AXES) {
    if (jog.axes[axis]) speed = Math.min(speed, axisRate(s, axis) ?? 0);
  }
  const percent = Math.min(100, overrideView(s)?.standing.feed ?? 100);
  return phonePiece(speed, percent, Object.keys(jog.axes).length);
}

function write(t: MotionTx, jog: JogFeed, at: number): void {
  const phone = jog.phone!;
  const refusal = pastTravel(t.s, jog);
  if (refusal || !(jog.pieceMm > 0) || distance(t.s, jog) !== jog.pieceMm) {
    beginHold(t, 'release', at);
    if (refusal) setMotion(t, { refusal });
    return;
  }
  const move: Partial<Record<MotionAxisLetter, number>> = {};
  for (const axis of JOG_AXES) {
    const sign = jog.axes[axis];
    if (sign) move[LETTER[axis]] = sign * jog.pieceMm;
  }
  const first = jog.sent === 0 ? {} : undefined;
  // Charge before the write. Neither acceptance nor time ever retires a piece.
  setMotion(t, { ...(first ? { firstJogPiece: first } : {}), jog: { ...jog, sent: jog.sent + 1,
    phone: { ...phone, count: phone.count + 1, due: at + 100 } } });
  queueLine(t, jogLine(move, jog.feed), 'jog', first);
}

function read(t: MotionTx, jog: JogFeed, at: number): void {
  const phone = jog.phone!;
  setMotion(t, { jog: { ...jog, phone: { ...phone, due: at + 100 } } });
  if (at - phone.fullAt >= 150) requestPoll(t);
  else t.set({ queue: [...t.s.queue, { purpose: 'poll', token: 'qr', phoneCapacity: true }] });
}

// G21 is followed by a complete rest poll. Fill to five on successive answers.
// The count can only grow between reads, even if the controller runs faster.
export function phoneAnswer(t: MotionTx, at: number): void {
  const jog = t.s.motion!.jog!;
  if (expireHold(t, at)) return;
  if (!jog.sent) {
    setMotion(t, { jog: { ...jog, phone: { ...jog.phone!, fullAt: at, due: at + 100 } } });
    return;
  }
  if (jog.phone!.count < 5) write(t, jog, at);
  else read(t, jog, at);
}

function countFromPoll(s: SessionState, jog: JogFeed, qr?: number): number {
  if (qr === undefined) {
    const p = completedPoll(s);
    if (!p || p.hold !== 0 || p.vel < 0) return -1;
    if (!jog.sent) return atRestPolled(s, p) ? 0 : -1;
    qr = p.qr;
  }
  const cls = machineClass(s);
  if (s.live.hold !== 0 || !cls || !['idle', 'running', 'jogging', 'end', 'programStop'].includes(cls)) return -1;
  return planner(s) - qr;
}

export function phonePoll(t: MotionTx, at: number, qr?: number): void {
  if (expireHold(t, at)) return;
  const jog = t.s.motion!.jog!;
  const phone = jog.phone!;
  // Time this connection's four ordered preflight answers. Leave room for
  // the next full poll and a line in the five-piece horizon, including override.
  const elapsed = at - phone.fullAt;
  const override = Math.max(100, overrideView(t.s)?.standing.feed ?? 100);
  if (!jog.sent && !(elapsed >= 0 && elapsed * override <= 11000)) {
    beginHold(t, 'release', at);
    setMotion(t, { phoneRefusal: 'slowBoard', refusal: 'Finish this on the computer.' });
    return;
  }
  const count = countFromPoll(t.s, jog, qr);
  if (!Number.isInteger(count) || count < 0 || count > phone.count) {
    beginHold(t, 'release', at);
    return;
  }
  const next = { ...jog, phone: { ...phone, count, fullAt: qr === undefined ? at : phone.fullAt } };
  if (count === 5) read(t, next, at);
  else write(t, jog.sent ? next : sized(next, distance(t.s, next)), at);
}
