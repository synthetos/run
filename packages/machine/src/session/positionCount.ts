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
 * as the answer to a position in doubt it opens them. A new connection compares the running time with the last look at
 * it from any page of this browser: a board that restarted meanwhile, or that cannot be told from one, opens them too.
 *
 * The check is kept over connections of this page; the browser keeps the zeros and the last look per board
 * (zeroRecord). Pure functions over the reducer's transition.
 */
import { foundAtRest } from './cutJob.ts';
import { homeRecordKey } from './homedAxes.ts';
import type { LiveState, OpenZeros, PositionCount, RunningTime, Shifted, ZeroRecord } from './liveState.ts';
import type { JogAxis } from './jogFeed.ts';
import { ZERO_AXES, afterHand, afterHoming, cleared, marked, opened } from './openZeros.ts';
import { keptNote } from './restNote.ts';
import { shiftedWith, underG92 } from './shiftedZeros.ts';
import type { FaultCause, SessionState } from './types.ts';

interface CountTx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

export const COUNT_TRUSTED: PositionCount = Object.freeze({ zeros: Object.freeze({}), frame: Object.freeze([]), switchZeros: Object.freeze({}) });

/**
 * The board's clock against the computer's: whole seconds on both sides, and a share of the time passed. The board's
 * seconds come from its chip's own RC oscillator, not from a crystal (450.08 xmega_rtc.c:42), which is set to 1 % at the
 * factory and moves with the temperature. Two test boards ran 0.022 % and 0.44 % slow, steadily (2027-01-01); others may
 * be further off. The rate of a board is not learned: in whole seconds most connections are too short to measure it.
 */
const ALLOWANCE = Object.freeze({ seconds: 3, share: 0.01 });
/** `up` starts again after 2^32 ticks of 1/1024 s (450.08 runtime.c:196), 48.5 days. Across that, less is no restart. */
const WRAP_S = 2 ** 32 / 1024;
/** A count this close to 0 before a restart is as good as unbroken, mm. */
const NEAR_ZERO = 0.1;
/** The axes whose position is verified at rest (`xyzAt`). */
const XYZ = ['x', 'y', 'z'] as const;

const patch = (t: CountTx, change: Partial<PositionCount>): void => t.set({ positionCount: { ...t.s.positionCount, ...change } });

/** A new connection keeps what is known of the board, and a refusal; an open check begins again. */
export function carryCount({ check, rest: _rest, look: _look, ...known }: PositionCount): PositionCount {
  return check === 'refused' ? { ...known, check } : known;
}

const looked = ({ up, at }: PositionCount): RunningTime | undefined => (up === undefined ? undefined : { up, at: at as number });

/** What the browser keeps for this board. */
export function zeroRecord(count: PositionCount): ZeroRecord {
  const { zeros, switchZeros, shifted, frame, inhibited, seen } = count;
  return { zeros, switchZeros, ...(shifted ? { shifted } : {}), frame, ...(inhibited?.length ? { inhibited } : {}), look: seen ?? looked(count) };
}

/**
 * The board is identified. Once per connection the browser's record goes before what this page remembers: another tab
 * can have had the board since. What this page saw of another board does not count. A refusal from an earlier
 * connection asks its question again.
 */
export function recallCount(t: CountTx & { requirePositionCheck(): void }): void {
  const key = homeRecordKey(t.s.identity);
  const { id, recalled } = t.s.positionCount;
  if (id !== key || recalled !== t.s.epoch) t.set({ positionCount: recall(t.s, key) });
  if (t.s.positionCount.check === 'refused') t.requirePositionCheck();
}

function recall(s: SessionState, key: string): PositionCount {
  const last = s.positionCount;
  const own = last.id === key ? last : undefined;
  const record = s.zeroRecords?.get(key);
  const { zeros, switchZeros } = record ?? own ?? COUNT_TRUSTED;
  const here = { id: key, recalled: s.epoch, switchZeros };
  // Marked by `updated` before the board was known: it restarted, whichever board this page saw last.
  if (last.epoch === s.epoch && last.recalled !== s.epoch) {
    return { ...here, epoch: s.epoch, check: 'refused', zeros: restarted(zeros), frame: [] };
  }
  const check = own ? own.check : s.overlays.includes('UNKNOWN') ? 'pending' : undefined;
  const frame = (own?.frame ?? []).filter((axis) => record === undefined || record.frame.includes(axis));
  const { shifted, inhibited } = record ?? own ?? COUNT_TRUSTED;
  return { ...own, ...here, shifted, check, zeros, frame, inhibited, seen: record?.look };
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

/** An update restarts the board. Which board that is shows only when it is identified (recallCount). */
export function updated(t: CountTx): void {
  patch(t, { epoch: t.s.epoch, check: 'refused' });
}

/** A fault was acknowledged. One that the board reported itself lost no line, so no restart went unseen. */
export function faultAcknowledged(t: CountTx, cause: FaultCause | undefined): void {
  if (cause === 'exceptionReport' && t.s.positionCount.check === 'pending') settleCount(t);
}

const restarted = (zeros: OpenZeros): OpenZeros => opened(zeros, ZERO_AXES, 'restart');

/** The board restarted on this connection. */
export function countBroken(t: CountTx): void {
  const { id, recalled, zeros, switchZeros } = t.s.positionCount;
  t.set({ positionCount: { id, recalled, check: 'refused', zeros: restarted(zeros), frame: [], switchZeros } });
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
    ...known, up, at, epoch: t.s.epoch, check, look: undefined, seen: undefined,
    ...since(t.s, { verdict, up, at }), frame: verdict === 'same' ? known.frame : [],
  } });
  if (verdict === 'same' && check === undefined) foundAtRest(t);
}

/**
 * On a new connection the last look from any page of this browser decides. Without a proof that the board stayed on
 * since, its zeros are open; a board never looked at before has none to open. After a restart the position and the
 * step counts both began at 0, so an axis inhibited before it is none now.
 */
function since(s: SessionState, { verdict, up, at }: { readonly verdict: Verdict; readonly up: number | undefined; readonly at: number }): Pick<PositionCount, 'zeros' | 'inhibited'> {
  const { id, epoch, seen, zeros, inhibited } = s.positionCount;
  const last = epoch !== s.epoch && id?.trim() ? seen ?? looked(s.positionCount) : undefined;
  const now = last ? byRunningTime(last, up, at) : verdict;
  if (now === 'restarted') return { zeros: restarted(zeros), inhibited: undefined };
  return { zeros: last && now === 'unknown' ? opened(zeros, ZERO_AXES, 'doubt') : zeros, inhibited };
}

/**
 * The answer after a silence on this connection. True when the board restarted in it. Every board that has a running
 * time answers with it (450.07 to 450.09 runtime.c:193), so without one the line was damaged on the way: it is asked
 * once more, and then the position is in doubt.
 */
export function restartedInSilence(t: CountTx & { requireOwnPositionCheck(): void }, value: unknown, at: number): boolean {
  const up = seconds(value);
  const { look, zeros } = t.s.positionCount;
  if (byRunningTime(looked(t.s.positionCount), up, at) === 'restarted') return true;
  if (up !== undefined) patch(t, { look: undefined, up, at });
  // While a move runs it is asked on: the question would take the base the move ends by (RT-2).
  else if (look !== 'again' || t.s.motion !== null) patch(t, { look: 'again' });
  else {
    patch(t, { look: undefined, zeros: opened(zeros, ZERO_AXES, 'doubt') });
    if (t.s.base.startsWith('IDLE_')) t.set({ base: 'CONNECTED_UNKNOWN' });
    t.requireOwnPositionCheck();
  }
  return false;
}

function compare(s: SessionState, up: number | undefined, at: number): Verdict {
  const last = s.positionCount;
  const here = last.epoch === s.epoch;
  // Boards without an id cannot be told apart.
  const verdict = here || last.id?.trim() ? byRunningTime(looked(last), up, at) : 'unknown';
  if (verdict !== 'unknown') return verdict;
  if (here && s.live.xyzAt !== undefined && !atZero(s.live.mpo)) return 'same';
  // A page that has not looked itself goes by the note an earlier one made of the board at rest (restNote.ts).
  return last.up === undefined ? byRunningTime(keptNote(s), up, at) : 'unknown';
}

/** Seconds since the last look, and how far the two clocks may be apart after them. */
function passed(last: RunningTime, at: number): { readonly away: number; readonly slack: number; readonly wraps: boolean } {
  const away = (at - last.at) / 1000;
  const slack = ALLOWANCE.seconds + ALLOWANCE.share * Math.max(0, away);
  return { away, slack, wraps: last.up + away + slack >= WRAP_S };
}

/** Did the board start at the moment it had started at by the last look? Later: it restarted. Earlier: a clock was set. */
function byRunningTime(last: RunningTime | null | undefined, up: number | undefined, at: number): Verdict {
  if (up === undefined || !last) return 'unknown';
  const { away, slack, wraps } = passed(last, at);
  // No time passes backwards: a clock set back by as long as the board had been on would hide its restart.
  if (wraps || away < 0) return 'unknown';
  if (up < last.up + away - slack) return 'restarted';
  // On for no longer than Run was away: it may just as well have restarted right after the last look.
  return up > away + slack && up <= last.up + away + slack ? 'same' : 'unknown';
}

/** A heartbeat (`up` in it). True when the board has been on for less time than before: it restarted. */
export function heartbeatRestarted(t: CountTx, value: unknown, at: number): boolean {
  const { epoch, check } = t.s.positionCount;
  if (epoch !== t.s.epoch || typeof value !== 'number') return false;
  const last = looked(t.s.positionCount);
  // Whole seconds against a time worked out to the millisecond.
  if (last && value < Math.floor(last.up) && !passed(last, at).wraps) return true;
  patch(t, { up: value, at, look: undefined, check: check === 'pending' ? undefined : check });
  return false;
}

function atZero(mpo: LiveState['mpo']): boolean {
  return XYZ.every((axis) => mpo[axis] === 0);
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
  if (rest !== undefined && atZero(mpo) && XYZ.some((axis) => Math.abs(rest[axis] as number) > NEAR_ZERO)) return true;
  patch(t, { rest: mpo });
  return false;
}

/** A zero goes out while the board may have a G92. Its answer and its read-back may never come. */
export function zeroSentUnderG92(t: CountTx, zero: { readonly system: number; readonly axes: readonly string[] }): void {
  patch(t, { shifted: shiftedWith(t.s.positionCount.shifted, zero, zero.axes) });
}

/** It was refused, or not sent after all: what was kept before it counts again. */
export function zeroNotTaken(t: CountTx, before: { readonly shifted: Shifted } | undefined): void {
  if (before !== undefined) patch(t, { shifted: before.shifted });
}

/** A work zero was set on these axes of `system` and read back. */
export function workZeroSet(t: CountTx, { system, axes }: { readonly system: number; readonly axes: readonly string[] }): void {
  const { zeros, frame, switchZeros, shifted } = t.s.positionCount;
  const under = underG92(t.s, axes);
  // After a restart its G92 is gone: homing does not bring back a zero that was set under one.
  const onSwitch = frame.filter((axis) => axes.includes(axis) && !under.includes(axis));
  patch(t, {
    zeros: cleared(zeros, system, axes), switchZeros: marked(cleared(switchZeros, system, axes), system, onSwitch),
    shifted: shiftedWith(shifted, { system, axes }, under),
  });
}

/** These axes were homed by their switches. That brings back a zero that was set while they were homed, and no other. */
export function homedBySwitch(t: CountTx, axes: readonly JogAxis[]): void {
  const { zeros, frame, switchZeros } = t.s.positionCount;
  patch(t, { zeros: afterHoming(zeros, switchZeros, axes), frame: ZERO_AXES.filter((axis) => frame.includes(axis) || axes.includes(axis)) });
}

/**
 * The position of these axes was set by hand. As the answer to an open position question it says that the machine may
 * have moved, also when the board's count is proven: then nothing says where the saved zeros stand now.
 */
export function setByHand(t: CountTx, axes: readonly JogAxis[]): void {
  const { check, zeros, frame, switchZeros } = t.s.positionCount;
  const asked = check !== undefined || t.s.overlays.includes('UNKNOWN');
  const open = asked ? opened(zeros, ZERO_AXES, 'doubt') : zeros;
  patch(t, { zeros: open, frame: frame.filter((axis) => !axes.includes(axis)), switchZeros: afterHand(switchZeros, open, axes) });
}
