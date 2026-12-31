/**
 * What an output press or Clear alarm sets in advance, taken back when its line is never written: the spindle direction
 * reserved for a start (spindleGuard.ts), and a Clear alarm after an interrupted Home (homeAlarm.ts).
 */
import type { PendingRead, SessionState } from './types.ts';

/** The words for a stop whose M5 or M9 got no answer. */
export const OUTPUTS_MAY_BE_ON = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";

interface Tx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

/** Returns true when one of `dropped` was a spindle, mist or flood start, or a Clear alarm. */
export function takeBackOutputs(t: Tx, dropped: readonly PendingRead[]): boolean {
  // The first dropped start knows what was reserved before all of them.
  const start = dropped.find((q) => q.directionBefore !== undefined);
  if (start !== undefined) {
    const { manualDirection: _never, ...live } = t.s.live;
    t.set({ live: start.directionBefore ? { ...live, manualDirection: start.directionBefore } : live });
  }
  const clear = dropped.some((q) => q.intent === 'clearAlarm');
  if (clear && t.s.live.homeAlarm === 'clearing') t.set({ live: { ...t.s.live, homeAlarm: 'clearable' } });
  return clear || dropped.some((q) => q.intent === 'spindleOn');
}
