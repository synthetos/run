/**
 * Whether the position the board counts is still the one Run last trusted (SAFETY §3, H19, H72).
 *
 * A board that restarts counts from 0 again, wherever the machine stands. "It hasn't moved" would then be true and
 * still make Run trust a wrong position, so that answer is taken only once the count is proven unbroken:
 * - an axis still reads as homed: the board keeps that in RAM, a restart clears it;
 * - on the same connection, a heartbeat: Run switched it on, a restart switches it off;
 * - on the same connection, the position is not 0, 0, 0: nothing but Run moves the machine there;
 * - the board has been on for longer than Run has not looked (`up` of `{"rt":null}`, seconds since it started).
 * Without one of these it is not proven, and only homing or Set position ends the question.
 *
 * After a restart, an update among them, the saved work zeros keep their numbers and stand somewhere else. They stay
 * open per axis until a new zero, or until a homing by switches when the zero was set against the switches too; Set
 * position does not make them right, and after a position in doubt it opens them.
 *
 * Kept over connections of this page, never stored. Pure functions over the reducer's transition.
 */
import type { LiveState, PositionCount } from './liveState.ts';
import type { JogAxis } from './jogFeed.ts';
import type { FaultCause, SessionState } from './types.ts';

interface CountTx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

export const COUNT_TRUSTED: PositionCount = Object.freeze({ zeros: Object.freeze([]), frame: Object.freeze([]), switchZeros: Object.freeze([]) });

const AXES = ['x', 'y', 'z'] as const;
type Axis = (typeof AXES)[number];
/** The board's clock against the computer's: 2 % and whole seconds on both sides. */
const DRIFT = 0.02;
const MARGIN_S = 3;
/** `up` starts again after 2^32 ticks of 1/1024 s (450.08 runtime.c:196). That close to it, less is no restart. */
const WRAP_S = 4_000_000;
/** A count this close to 0 before a restart is as good as unbroken, mm. */
const NEAR_ZERO = 0.1;

const patch = (t: CountTx, change: Partial<PositionCount>): void => t.set({ positionCount: { ...t.s.positionCount, ...change } });

/** A new connection keeps what is known of the board, not the open check. */
export function carryCount({ check: _check, rest: _rest, ...known }: PositionCount): PositionCount {
  return known;
}

/** The connection ends. The board was on until its last line, also through a long job without heartbeats. */
export function lastLook(t: CountTx): void {
  const { up, at, epoch, check } = t.s.positionCount;
  const heard = t.s.live.lastRxAt;
  if (up === undefined || at === undefined || heard === undefined || epoch !== t.s.epoch || check !== undefined || t.s.overlays.length > 0) return;
  patch(t, { up: up + (heard - at) / 1000, at: heard });
}

/** The position is in doubt. What was refused before stays refused until it is settled. */
export function doubtCount(t: CountTx): void {
  if (t.s.positionCount.check === undefined) patch(t, { check: 'pending' });
}

/** Homing or Set position has settled it. */
export function settleCount(t: CountTx): void {
  patch(t, { check: undefined });
}

/**
 * An update restarts the board, so its saved zeros are open, also when this page never saw the board before. The
 * check of the machine is still taken (SAFETY §4.8): the restore needs it, and Home and Set position are locked there.
 */
export function updated(t: CountTx): void {
  countBroken(t);
  patch(t, { epoch: t.s.epoch, check: undefined });
}

/** A fault was acknowledged. One that the board reported itself lost no line, so no restart went unseen. */
export function faultAcknowledged(t: CountTx, cause: FaultCause | undefined): void {
  if (cause === 'exceptionReport' && t.s.positionCount.check === 'pending') settleCount(t);
}

/** The board restarted on this connection. */
export function countBroken(t: CountTx): void {
  const { id, switchZeros } = t.s.positionCount;
  t.set({ positionCount: { id, check: 'refused', zeros: AXES, frame: [], switchZeros } });
}

/** At the end of READING: a homed flag outlives no restart. */
export function countFromFlags(t: CountTx): void {
  if (t.s.positionCount.check !== 'pending') return;
  const { home, hom } = t.s.homingFlags ?? {};
  const axes = typeof hom === 'object' && hom !== null ? Object.values(hom) : [];
  if (home === 1 || axes.includes(1)) settleCount(t);
}

type Verdict = 'same' | 'restarted' | 'unknown';

/** Once per identification, when the board's position has been read and `{"rt":null}` is answered. */
export function runningTimeRead(t: CountTx, value: unknown, at: number): void {
  const up = typeof value === 'number' ? value : undefined;
  const known = t.s.positionCount;
  const id = t.s.identity?.id;
  const sameBoard = known.epoch === t.s.epoch || (!!id?.trim() && known.id === id);
  const verdict = sameBoard ? compare(t.s, up, at) : 'unknown';
  const { zeros, switchZeros } = sameBoard ? known : COUNT_TRUSTED;
  const restartedHere = verdict === 'restarted' && known.epoch === t.s.epoch;
  const proven = known.check === 'pending' ? verdict === 'same' : known.check === undefined;
  const check = proven && !restartedHere ? undefined : 'refused';
  t.set({ positionCount: {
    ...known, id, up, at, epoch: t.s.epoch, check, switchZeros,
    zeros: verdict === 'restarted' ? AXES : zeros, frame: verdict === 'same' ? known.frame : [],
  } });
}

function compare(s: SessionState, up: number | undefined, at: number): Verdict {
  const last = s.positionCount;
  if (last.epoch === s.epoch && s.live.xyzAt !== undefined && !atZero(s.live.mpo)) return 'same';
  if (up === undefined || last.up === undefined || last.up > WRAP_S) return 'unknown';
  const away = (at - (last.at as number)) / 1000;
  const slack = MARGIN_S + DRIFT * away;
  if (up < last.up + away - slack) return 'restarted';
  // On for no longer than Run was away: it may just as well have restarted right after the last look.
  return up > away + slack && up <= last.up + away + slack ? 'same' : 'unknown';
}

/** A heartbeat (`up` in it). True when the board has been on for less time than before: it restarted. */
export function heartbeatRestarted(t: CountTx, value: unknown, at: number): boolean {
  const { up, epoch, check } = t.s.positionCount;
  if (epoch !== t.s.epoch || typeof value !== 'number') return false;
  // Whole seconds against a time worked out to the millisecond.
  if (up !== undefined && value < Math.floor(up) && up <= WRAP_S) return true;
  patch(t, { up: value, at, check: check === 'pending' ? undefined : check });
  return false;
}

function atZero(mpo: LiveState['mpo']): boolean {
  return AXES.every((axis) => mpo[axis] === 0);
}

/** After each line of the board. True when the verified position at rest is suddenly 0, 0, 0 without a move. */
export function jumpedToZero(t: CountTx): boolean {
  const { rest } = t.s.positionCount;
  if (!t.s.base.startsWith('IDLE_') || t.s.motion !== null) {
    if (rest !== undefined) patch(t, { rest: undefined });
    return false;
  }
  const { mpo, xyzAt } = t.s.live;
  if (xyzAt === undefined || mpo === rest) return false;
  if (rest !== undefined && atZero(mpo) && AXES.some((axis) => Math.abs(rest[axis] as number) > NEAR_ZERO)) return true;
  patch(t, { rest: mpo });
  return false;
}

const without = <A extends string>(from: readonly A[], axes: readonly string[]): readonly A[] => from.filter((axis) => !axes.includes(axis));
const joined = (axes: readonly Axis[], more: readonly string[]): readonly Axis[] => AXES.filter((axis) => axes.includes(axis) || more.includes(axis));

/** A work zero was set on these axes and read back. */
export function workZeroSet(t: CountTx, axes: readonly string[]): void {
  const { zeros, frame, switchZeros } = t.s.positionCount;
  const onSwitch = frame.filter((axis) => axes.includes(axis));
  patch(t, { zeros: without(zeros, axes), switchZeros: joined(without(switchZeros, axes), onSwitch) });
}

/** These axes were homed by their switches. That brings back a zero that was set against the switches, and no other. */
export function homedBySwitch(t: CountTx, axes: readonly JogAxis[]): void {
  const { zeros, frame, switchZeros } = t.s.positionCount;
  const wrong = without(zeros, switchZeros);
  patch(t, {
    zeros: without(zeros, switchZeros.filter((axis) => axes.includes(axis))),
    frame: joined(frame, axes),
    switchZeros: joined(switchZeros, without(axes, wrong)),
  });
}

/** The position of these axes was set by hand. When it was in doubt, nothing says where the saved zeros stand now. */
export function setByHand(t: CountTx, axes: readonly JogAxis[]): void {
  const { check, zeros, frame, switchZeros } = t.s.positionCount;
  const open = check === undefined ? zeros : joined(zeros, axes);
  // A zero that is open keeps what it was set against: homing can still bring it back.
  patch(t, { zeros: open, frame: without(frame, axes), switchZeros: without(switchZeros, without(axes, open)) });
}

/** What the page sees. */
export function countView({ check, zeros }: PositionCount): { readonly trusted: boolean; readonly zeros: readonly JogAxis[] } {
  return { trusted: check === undefined, zeros };
}
