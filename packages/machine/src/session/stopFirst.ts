/**
 * What switches off or stops goes before what can wait (SAFETY §4.4). One line is in flight at a time, so a line at the
 * end of the queue would follow every read in it: M5 a third of a second after Spindle off, and more than a second
 * while a connection is being set up.
 *
 * These step back: the reads of values and settings that no step in progress depends on, the read-back of a change
 * among them (its reads keep their order), and the connection's status-report configuration. Everything else, and all that stands in front of it, keeps its place: an M5 never
 * overtakes the M3 it ends. The line already written stays.
 *
 * Pure.
 */
import type { PendingRead, SessionState } from './types.ts';

/** `probeZ` without a line is a read of the probe's settings. */
const LATER: ReadonlySet<PendingRead['purpose']> = new Set(['request', 'jobPrep', 'seed', 'probeZ', 'report']);

/** The last read of a position set by hand may wait like the others: the board stands, and it answers when it comes. */
function canWait(q: PendingRead): boolean {
  const step = q.then === 'positionSet' ? undefined : q.then;
  return LATER.has(q.purpose) && [q.line, step, q.jogTravel].every((mark) => mark === undefined);
}

/** Where what can wait begins, at the end of the queue. */
function tail(queue: readonly PendingRead[]): number {
  let at = queue.length;
  while (at > 0 && canWait(queue[at - 1] as PendingRead)) at -= 1;
  return at;
}

/** The queue with `entries` added: before what can wait for `off` and for all a full stop queues, else at the end. */
export function added({ queue, motion }: SessionState, entries: readonly PendingRead[], off = false): readonly PendingRead[] {
  const at = off || motion?.reason === 'stopJob' ? tail(queue) : queue.length;
  return [...queue.slice(0, at), ...entries, ...queue.slice(at)];
}
