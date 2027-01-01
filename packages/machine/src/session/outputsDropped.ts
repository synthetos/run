/**
 * What an output press or Clear alarm sets in advance, taken back when its line is never written: the spindle direction
 * reserved for a start (spindleGuard.ts), and a Clear alarm after an interrupted Home (homeAlarm.ts).
 */
import type { OffLine } from './liveState.ts';
import type { PendingRead, SessionState } from './types.ts';

/** The words for a stop whose M5 or M9 got no answer. */
export const OUTPUTS_MAY_BE_ON = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";

const OFF_LINES: readonly OffLine[] = ['M5', 'M9'];

/** An `M5` or `M9` of a stop, a Spindle off or a tool change. */
function ownOff({ intent, line }: PendingRead): boolean {
  return (intent === 'stopJob' || intent === 'spindleOffNow') && OFF_LINES.includes(line as OffLine);
}

/** Of these lines, the board did not take the `M5` and `M9`: refused, not answered, or never sent. It owes them from now on. */
export function noteOffMissed(t: Tx, lines: readonly PendingRead[]): void {
  oweOff(t, lines.filter(ownOff).map((q) => q.line as OffLine));
}

export function oweOff(t: Tx, lines: readonly OffLine[] = OFF_LINES): void {
  const owed = new Set([...(t.s.offOwed ?? []), ...lines]);
  if (owed.size > 0) t.set({ offOwed: [...owed] });
}

/** The board took these. */
export function noteOffTaken(t: Tx, lines: readonly OffLine[]): void {
  if (t.s.offOwed?.length) t.set({ offOwed: t.s.offOwed.filter((l) => !lines.includes(l)) });
}

/** The answer to a line of the motion layer. */
export function noteOffAnswer(t: Tx, e: PendingRead, status: number): void {
  if (status !== 0) noteOffMissed(t, [e]);
  else if (OFF_LINES.includes(e.line as OffLine)) noteOffTaken(t, [e.line as OffLine]);
}

/** Those words while they are true. Worked out from what is owed, never from a message, which another one may replace. */
export function outputsMayBeOn({ offOwed }: SessionState): { readonly outputsMayBeOn?: string } {
  return offOwed?.length ? { outputsMayBeOn: OUTPUTS_MAY_BE_ON } : {};
}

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
