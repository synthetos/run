/**
 * The one place that empties the queue. A press owns all its lines and later steps: the owner of a dropped line ends its
 * press here, so nothing more of it is ever written and it is never called done.
 *
 * What a stop queued stays and goes out where SAFETY §4.1 allows it: on a stale link the M5 and M9 of a Spindle off
 * press and of a tool change, and the closing lines of a Stop job; after a FAULT see `offsAfterFault`. While the board
 * is being identified nothing stays: only `!` may go to a board that is not classified.
 */
import { endPendingChange, failReadback } from '../changeReceipt.ts';
import { orphanStopAfter } from '../faultStop.ts';
import { noteOffMissed, takeBackOutputs } from '../outputsDropped.ts';
import type { FaultCause, PendingRead, SessionState } from '../types.ts';
import { unanswered } from '../unanswered.ts';
import type { ReducerDeps } from './deps.ts';
import { flagUnsent } from './flagUnsent.ts';
import type { Tx } from './transaction.ts';

function ofStop(entry: PendingRead): boolean {
  return entry.intent === 'spindleOffNow' || entry.intent === 'stopJob';
}

/** A line was not answered in time. `missed`: that line. */
export function dropQueue(t: Tx, missed: PendingRead, at: number, deps: ReducerDeps): void {
  const dropped = t.s.queue.filter((q) => !ofStop(q));
  t.set({ queue: t.s.queue.filter(ofStop) });
  tellOwners(t, dropped, { missed, at }, deps);
}

/** A press line was held back as it was to be written: its press ends as when it had been dropped from the queue. */
export function lineHeldBack(t: Tx, line: PendingRead, at: number, deps: ReducerDeps): void {
  // Stop job was pressed just before these were to be written.
  if (line.purpose === 'jobRuntime') return flagUnsent(t, [line], deps);
  if (line.purpose === 'lineMode') return deps.features.onLineModeAnswer?.(t, null, at);
  if (line.purpose !== 'motion') return;
  noteOffMissed(t, [line]);
  if (ofStop(line)) return deps.features.onPressDropped?.(t, [], line, at);
  const rest = t.s.queue.filter((q) => q.purpose === 'motion' && !ofStop(q));
  t.set({ queue: t.s.queue.filter((q) => !rest.includes(q)) });
  deps.features.onPressDropped?.(t, [line, ...rest], line, at);
}

/** Identification ended or starts again: nothing that was queued may follow. */
export function clearQueue(t: Tx, deps: ReducerDeps): void {
  const dropped = t.s.queue;
  t.set({ queue: [] });
  tellOwners(t, dropped, { missed: { token: 'sr', purpose: 'splice' }, at: t.s.live.lastRxAt ?? 0 }, deps);
}

/** A FAULT or a lost link, which say themselves what happened: only what a press had set in advance is taken back. */
export function endPresses(t: Tx, at: number): void {
  takeBackOutputs(t, t.s.queue);
  endPendingChange(t, at);
}

function tellOwners(t: Tx, dropped: readonly PendingRead[], why: { readonly missed: PendingRead; readonly at: number }, deps: ReducerDeps): void {
  const { missed, at } = why;
  settingsDropped(t, dropped, missed, deps);
  const unread = dropped.find((q) => q.receipt !== undefined);
  if (unread !== undefined) failReadback(t, unread, at);
  deps.features.onPressDropped?.(t, dropped, missed, at);
}

/** A settings write or a bootloader entry that lost a gate read. What follows the gate goes out at once, never behind another line. */
function settingsDropped(t: Tx, dropped: readonly PendingRead[], missed: PendingRead, deps: ReducerDeps): void {
  const why = `the board did not answer ${unanswered(missed)} in time`;
  if (dropped.some((q) => q.purpose === 'gate')) deps.finishSettingWrite(t, 'refused', `Not written: ${why}.`);
  if (dropped.some((q) => q.purpose === 'bootGate')) deps.refuseBoot(t, why);
}

/**
 * The M5 and M9 a press had queued before a FAULT latched: they still go out, as for the same press just after it
 * (SAFETY §4.4, Stop job and Spindle off). Not after a restart banner, where nothing older may be sent, not in ALARM,
 * and with ORPHANED_MOTION only after the faults that leave the full stop. An off press not while the machine moves or
 * a job runs (`busy`): held moves get only `!`, and the job's own full stop has its M5.
 */
export function offsAfterFault(s: SessionState, cause: FaultCause, busy: boolean): readonly PendingRead[] {
  if (cause === 'bannerAfterReady' || s.base === 'ALARM') return [];
  if (s.overlays.includes('ORPHANED_MOTION') && !orphanStopAfter(cause)) return [];
  // The full stop queues its own only after a confirmed hold or flush, with the planner empty.
  const full = s.motion?.phase === 'finish' && s.motion.reason === 'stopJob';
  return s.queue.filter((q) => (full && (q.line === 'M5' || q.line === 'M9')) || (!busy && q.offWrite !== undefined));
}
