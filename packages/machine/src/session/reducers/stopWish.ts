/**
 * Stop job or Spindle off pressed while the board is still identified or read (SAFETY §4.4). `!` goes out at once, as
 * for any board that is not classified yet. If the board is then classified, the rest of the stop follows, once. The
 * wish ends with the connection, and with a board reset, which has turned everything off.
 *
 * Reports of motion stop the questions of the identification (PN §2.3 step 0). After the press the remaining ones are
 * asked once the board reports that it holds or stands still: else the board would never be classified and the spindle
 * would stay on (bench 201, run 6, 2026-12-31). ORPHANED_MOTION stays on; the allow matrix admits these reads by
 * `askAfterStop`. When the hold is not reported in time, the board moves again or a question gets no answer, the wish
 * ends there and `!` is all that was sent.
 */
import { MOTION_LIMITS } from '../motion/limits.ts';
import type { LiveState, ProbeProgress, SessionIntent } from '../types.ts';
import type { ReducerDeps } from './deps.ts';
import type { Tx } from './transaction.ts';

export function noteStopWish(t: Tx, intent: SessionIntent['intent']): void {
  if (intent === 'feedhold' || (t.s.base !== 'IDENTIFYING' && t.s.base !== 'READING')) return;
  t.set({ stopWanted: true });
  if (t.s.probe?.stoppedByMotion) awaitHold(t, t.s.probe);
}

/**
 * The time a hold may take (§4.4 step 3): one window from the press, or from the end of the questions when that is
 * later. A full stop never starts by itself long after the press; a new press starts a new window. A quiet time before
 * the next identification keeps the timer: the board is asked again after it anyway.
 */
function awaitHold(t: Tx, probe: ProbeProgress): void {
  if (probe.settling === 'none') t.arm('settle', MOTION_LIMITS.stopStepMs);
}

/** That time is over. Questions already under way are bounded by their own answer times. */
export function expireStopWish(t: Tx, probe: ProbeProgress): void {
  if (!probe.askAfterStop) dropStopWish(t);
}

/**
 * Reports of motion stop the questions of the identification. With a press before that, the time for the hold starts
 * here; the reports after this one do not start it again.
 */
export function stopQuestions(t: Tx): void {
  giveUpAfterStop(t);
  const before = t.s.probe as ProbeProgress;
  const probe: ProbeProgress = { ...before, stoppedByMotion: true };
  t.set({ queue: [], probe });
  if (t.s.stopWanted && !before.stoppedByMotion) awaitHold(t, probe);
}

/** The board moves again, or does not answer, after it had reported the hold: nothing more by itself. */
export function giveUpAfterStop(t: Tx): void {
  if (endAskAfterStop(t)) dropStopWish(t);
}

/** The questions after the hold are over, answered or not: the allow matrix admits no read for them any more. */
export function endAskAfterStop(t: Tx): boolean {
  if (!t.s.probe?.askAfterStop) return false;
  const { askAfterStop: _over, ...probe } = t.s.probe;
  t.set({ probe });
  return true;
}

/** Idle, program stop and program end, as on every TinyG; 6 with hold 6 is a finished hold. */
function atRest({ stat, hold, vel }: LiveState): boolean {
  return vel === 0 && (stat === 1 || stat === 3 || stat === 4 || (stat === 6 && hold === 6));
}

/** Called after the press, each report and each answer. With an answer still owed (a late one too) nothing is asked. */
export function goOnAfterStop(t: Tx, deps: ReducerDeps): void {
  const { probe, writing, expected, stopWanted, live } = t.s;
  if (!stopWanted || !probe?.stoppedByMotion || probe.askAfterStop || t.s.classification !== null) return;
  // `next` 0: the first line has no answer that shows it was read as a status request. Then only `!` (H49).
  if (probe.next === 0 || writing !== null || expected.length > 0 || !atRest(live)) return;
  t.emit({ kind: 'log', text: 'probe: the board is at rest after Stop job; Run asks the remaining questions' });
  // `normalized`: an empty answer must not lead to the `{jv:4}` write.
  deps.advanceProbe(t, { ...probe, normalized: true, askAfterStop: true });
}

export function dropStopWish(t: Tx): void {
  t.set({ stopWanted: false });
}

/** The board is read. Where the full stop is not allowed, the `!` already sent is all there is. */
export function followStopWish(t: Tx, at: number, { features }: ReducerDeps): void {
  if (!t.s.stopWanted) return;
  dropStopWish(t);
  features.onMotionStop?.(t, { intent: 'stopJob' }, at);
}
