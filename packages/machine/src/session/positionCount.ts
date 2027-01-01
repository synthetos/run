/**
 * Whether the position the board counts is still the one Run last trusted (SAFETY §3, H19, H72).
 *
 * A board that restarts counts from 0 again, wherever the machine stands. "It hasn't moved" would then be true and
 * still make Run trust a wrong position, so that answer is taken only once the count is proven unbroken:
 * - an axis still reads as homed: the board keeps that in RAM, a restart clears it;
 * - on the same connection, a heartbeat: Run switched it on, a restart switches it off;
 * - the board has been on for longer than Run has not looked (`up` of `{"rt":null}`, seconds since it started);
 * - on the same connection, the position is not 0, 0, 0 and the running time shows no restart.
 * Without one of these it is not proven, and only homing or Set position ends the question, on every later connection
 * too: a firmware update is a restart like any other.
 *
 * After a restart the saved work zeros stand somewhere else (openZeros.ts). Set position does not make them right, and
 * after a position in doubt it opens them.
 *
 * Kept over connections of this page; the browser keeps the zeros per board (zeroRecord). Pure functions over the
 * reducer's transition.
 */
import { foundAtRest } from './cutJob.ts';
import { homeRecordKey } from './homedAxes.ts';
import type { LiveState, OpenZeros, PositionCount, RestNote, ZeroRecord } from './liveState.ts';
import type { JogAxis } from './jogFeed.ts';
import { ZERO_AXES, afterHand, afterHoming, cleared, marked, opened } from './openZeros.ts';
import { keptNote } from './restNote.ts';
import type { FaultCause, SessionState } from './types.ts';

interface CountTx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

export const COUNT_TRUSTED: PositionCount = Object.freeze({ zeros: Object.freeze({}), frame: Object.freeze([]), switchZeros: Object.freeze({}) });

/** The board's clock against the computer's: 2 % and whole seconds on both sides. */
const DRIFT = 0.02;
const MARGIN_S = 3;
/** `up` starts again after 2^32 ticks of 1/1024 s (450.08 runtime.c:196). That close to it, less is no restart. */
const WRAP_S = 4_000_000;
/** A count this close to 0 before a restart is as good as unbroken, mm. */
const NEAR_ZERO = 0.1;

const patch = (t: CountTx, change: Partial<PositionCount>): void => t.set({ positionCount: { ...t.s.positionCount, ...change } });

/** A new connection keeps what is known of the board, and a refusal; an open check begins again. */
export function carryCount({ check, rest: _rest, look: _look, ...known }: PositionCount): PositionCount {
  return check === 'refused' ? { ...known, check } : known;
}

/** What the browser keeps for this board. */
export function zeroRecord({ zeros, switchZeros }: PositionCount): ZeroRecord {
  return { zeros, switchZeros };
}

/**
 * The board is identified. What this page saw of it goes before the browser's record; what it saw of another board
 * does not count. A refusal from an earlier connection asks its question again.
 */
export function recallCount(t: CountTx & { requirePositionCheck(): void }): void {
  const key = homeRecordKey(t.s.identity);
  const { id, epoch } = t.s.positionCount;
  const record = t.s.zeroRecords?.get(key);
  // An update on a page that never saw the board: its restart is known, and nothing else.
  if (id === undefined && epoch === t.s.epoch) patch(t, { id: key, switchZeros: record?.switchZeros ?? {} });
  else if (id !== key) {
    const check = t.s.overlays.includes('UNKNOWN') ? 'pending' : undefined;
    t.set({ positionCount: { ...COUNT_TRUSTED, ...record, id: key, check } });
  }
  if (t.s.positionCount.check === 'refused') t.requirePositionCheck();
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

/** An update restarts the board, also when this page never saw it before. */
export function updated(t: CountTx): void {
  countBroken(t);
  patch(t, { epoch: t.s.epoch });
}

/** A fault was acknowledged. One that the board reported itself lost no line, so no restart went unseen. */
export function faultAcknowledged(t: CountTx, cause: FaultCause | undefined): void {
  if (cause === 'exceptionReport' && t.s.positionCount.check === 'pending') settleCount(t);
}

const restarted = (zeros: OpenZeros): OpenZeros => opened(zeros, ZERO_AXES, 'restart');

/** The board restarted on this connection. */
export function countBroken(t: CountTx): void {
  const { id, zeros, switchZeros } = t.s.positionCount;
  t.set({ positionCount: { id, check: 'refused', zeros: restarted(zeros), frame: [], switchZeros } });
}

/** At the end of READING: a homed flag outlives no restart. */
export function countFromFlags(t: CountTx): void {
  if (t.s.positionCount.check !== 'pending') return;
  const { home, hom } = t.s.homingFlags ?? {};
  const axes = typeof hom === 'object' && hom !== null ? Object.values(hom) : [];
  if (home === 1 || axes.includes(1)) settleCount(t);
}

type Verdict = 'same' | 'restarted' | 'unknown';

const seconds = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);

/** Once per identification, when the board's position has been read and `{"rt":null}` is answered. */
export function runningTimeRead(t: CountTx, value: unknown, at: number): void {
  const up = seconds(value);
  const known = t.s.positionCount;
  const verdict = compare(t.s, up, at);
  const restartedHere = verdict === 'restarted' && known.epoch === t.s.epoch;
  const proven = known.check === 'pending' ? verdict === 'same' : known.check === undefined;
  const check = proven && !restartedHere ? undefined : 'refused';
  t.set({ positionCount: {
    ...known, up, at, epoch: t.s.epoch, check, look: undefined,
    zeros: verdict === 'restarted' ? restarted(known.zeros) : known.zeros, frame: verdict === 'same' ? known.frame : [],
  } });
  if (verdict === 'same' && check === undefined) foundAtRest(t);
}

/** The answer after a silence on this connection. True when the board restarted in it; else nothing was lost. */
export function restartedInSilence(t: CountTx, value: unknown, at: number): boolean {
  const up = seconds(value);
  if (byRunningTime(t.s.positionCount, up, at) === 'restarted') return true;
  patch(t, { look: undefined, ...(up === undefined ? {} : { up, at }) });
  return false;
}

function compare(s: SessionState, up: number | undefined, at: number): Verdict {
  const last = s.positionCount;
  const here = last.epoch === s.epoch;
  // Boards without an id cannot be told apart.
  const verdict = here || last.id?.trim() ? byRunningTime(last, up, at) : 'unknown';
  if (verdict !== 'unknown') return verdict;
  if (here && s.live.xyzAt !== undefined && !atZero(s.live.mpo)) return 'same';
  return last.up === undefined ? sinceNote(keptNote(s), up, at) : 'unknown';
}

/**
 * An earlier page's look, on a page that has none of its own. The time between the two comes from the computer's
 * clock, which may have been set since: only a shorter running time shows a restart.
 */
function sinceNote(note: RestNote | null, up: number | undefined, at: number): Verdict {
  if (note === null || up === undefined) return 'unknown';
  if (up < Math.floor(note.up) && note.up <= WRAP_S) return 'restarted';
  return byRunningTime(note, up, at) === 'same' ? 'same' : 'unknown';
}

function byRunningTime(last: Pick<PositionCount, 'up' | 'at'>,up: number | undefined, at: number): Verdict {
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
  patch(t, { up: value, at, look: undefined, check: check === 'pending' ? undefined : check });
  return false;
}

function atZero(mpo: LiveState['mpo']): boolean {
  return ZERO_AXES.every((axis) => mpo[axis] === 0);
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
  if (rest !== undefined && atZero(mpo) && ZERO_AXES.some((axis) => Math.abs(rest[axis] as number) > NEAR_ZERO)) return true;
  patch(t, { rest: mpo });
  return false;
}

/** A work zero was set on these axes of `system` and read back. */
export function workZeroSet(t: CountTx, { system, axes }: { readonly system: number; readonly axes: readonly string[] }): void {
  const { zeros, frame, switchZeros } = t.s.positionCount;
  const onSwitch = frame.filter((axis) => axes.includes(axis));
  patch(t, { zeros: cleared(zeros, system, axes), switchZeros: marked(cleared(switchZeros, system, axes), system, onSwitch) });
}

/** These axes were homed by their switches. That brings back a zero that was set while they were homed, and no other. */
export function homedBySwitch(t: CountTx, axes: readonly JogAxis[]): void {
  const { zeros, frame, switchZeros } = t.s.positionCount;
  patch(t, { zeros: afterHoming(zeros, switchZeros, axes), frame: ZERO_AXES.filter((axis) => frame.includes(axis) || axes.includes(axis)) });
}

/** The position of these axes was set by hand. When it was in doubt, nothing says where the saved zeros stand now. */
export function setByHand(t: CountTx, axes: readonly JogAxis[]): void {
  const { check, zeros, frame, switchZeros } = t.s.positionCount;
  const open = check === undefined ? zeros : opened(zeros, axes, 'doubt');
  patch(t, { zeros: open, frame: frame.filter((axis) => !axes.includes(axis)), switchZeros: afterHand(switchZeros, open, axes) });
}
