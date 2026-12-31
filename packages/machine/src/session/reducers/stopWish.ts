/**
 * Stop job or Spindle off pressed while the board is still identified or read (SAFETY §4.4). `!` goes out at once, as
 * for any board that is not classified yet. If the board is then classified, the rest of the stop follows, once. The
 * wish ends with the connection, and with a board reset, which has turned everything off.
 *
 * Reports of motion stop the questions of the identification (PN §2.3 step 0). After the press the remaining ones are
 * asked once the board reports that it holds or stands still: else the board would never be classified and the spindle
 * would stay on (bench 201, run 6, 2026-12-31).
 */
import { MOTION_LIMITS } from '../motion/limits.ts';
import type { LiveState, ProbeProgress, SessionIntent } from '../types.ts';
import type { ReducerDeps } from './deps.ts';
import type { Tx } from './transaction.ts';

export function noteStopWish(t: Tx, intent: SessionIntent['intent'], at: number): void {
  if (intent !== 'feedhold' && (t.s.base === 'IDENTIFYING' || t.s.base === 'READING')) t.set({ stopWanted: true, stopWantedAt: at });
}

/** Reports of motion stop the questions of the identification. */
export function stopQuestions(t: Tx): void {
  t.set({ queue: [], probe: { ...(t.s.probe as ProbeProgress), stoppedByMotion: true } });
}

/** Idle, program stop and program end, as on every TinyG; 6 with hold 6 is a finished hold. */
function atRest({ stat, hold, vel }: LiveState): boolean {
  return vel === 0 && (stat === 1 || stat === 3 || stat === 4 || (stat === 6 && hold === 6));
}

/** Pressed, and at rest within the time a hold may take (§4.4 step 3): a full stop never starts long after the press. */
function heldAfterStop(t: Tx): boolean {
  const { stopWanted, stopWantedAt, live } = t.s;
  return stopWanted === true && atRest(live) && (live.lastRxAt as number) - (stopWantedAt as number) <= MOTION_LIMITS.stopStepMs;
}

/** Called after the press, each report and each answer. With an answer still owed (a late one too) nothing is asked. */
export function goOnAfterStop(t: Tx, deps: ReducerDeps): void {
  const { probe, writing, expected } = t.s;
  if (probe?.stoppedByMotion !== true || t.s.classification !== null || !t.s.overlays.includes('ORPHANED_MOTION')) return;
  // `next` 0: the first line has no answer that shows it was read as a status request. Then only `!` (H49).
  if (probe.next === 0 || writing !== null || expected.length > 0 || !heldAfterStop(t)) return;
  t.emit({ kind: 'log', text: 'probe: the board is at rest after Stop job; Run asks the remaining questions' });
  // The end of the reads judges ORPHANED_MOTION again: held moves are motion of an earlier page.
  t.requirePositionCheck();
  t.removeOverlay('ORPHANED_MOTION');
  deps.advanceProbe(t, probe);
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
