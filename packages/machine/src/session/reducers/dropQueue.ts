/**
 * The one place that empties the queue. A press owns all its lines and later steps: the owner of a dropped line ends its
 * press here, so nothing more of it is ever written and it is never called done.
 *
 * What a stop queued stays and goes out where SAFETY §4.1 allows it: on a stale link the M5 and M9 of a Spindle off
 * press and of a tool change, and the closing lines of a Stop job; after a FAULT see `offsAfterFault`. While the board
 * is being identified nothing stays: only `!` may go to a board that is not classified.
 */
import { endPendingChange } from '../changeReceipt.ts';
import { fullStopAfter, orphanStopAfter } from '../faultStop.ts';
import { takeBackOutputs } from '../outputsDropped.ts';
import type { FaultCause, PendingRead, SessionState } from '../types.ts';
import { unanswered } from '../unanswered.ts';
import type { ReducerDeps } from './deps.ts';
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
  if (dropped.some((q) => q.receipt !== undefined)) endPendingChange(t, at);
  deps.features.onPressDropped?.(t, dropped, missed, at);
}

/** A settings write or a bootloader entry that lost a gate read. What follows the gate goes out at once, never behind another line. */
function settingsDropped(t: Tx, dropped: readonly PendingRead[], missed: PendingRead, deps: ReducerDeps): void {
  const why = `the board did not answer ${unanswered(missed)} in time`;
  if (dropped.some((q) => q.purpose === 'gate')) deps.finishSettingWrite(t, 'refused', `Not written: ${why}.`);
  if (dropped.some((q) => q.purpose === 'bootGate')) deps.refuseBoot(t, why);
}

/**
 * The M5 and M9 a press had queued before a FAULT latched: they still go out (SAFETY §4.1: Stop job and Spindle off are
 * allowed under a FAULT). Not after the faults that let Run start no full stop by itself, and not in ALARM. An off press
 * not while the machine moves or a job runs (`busy`): held moves get only `!`, and the job's own full stop has its M5.
 */
export function offsAfterFault(s: SessionState, cause: FaultCause, busy: boolean): readonly PendingRead[] {
  if (!fullStopAfter(cause) || s.base === 'ALARM') return [];
  if (s.overlays.includes('ORPHANED_MOTION') && !orphanStopAfter(cause)) return [];
  // The full stop queues its own only after a confirmed hold or flush, with the planner empty.
  const full = s.motion?.phase === 'finish' && s.motion.reason === 'stopJob';
  return s.queue.filter((q) => (full && (q.line === 'M5' || q.line === 'M9')) || (!busy && q.offWrite !== undefined));
}
