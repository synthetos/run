/**
 * The one place that empties the queue when the board does not answer. A press owns all its lines and later steps:
 * the owner of a dropped line ends its press here, so nothing more of it is ever written and it is never called done.
 *
 * What a stop queued stays and goes out: the M5 and M9 of a Spindle off press, and the closing lines of a Stop job
 * (SAFETY §4.1, normative rule: stops are allowed on a stale link).
 */
import type { PendingRead } from '../types.ts';
import type { ReducerDeps } from './deps.ts';
import type { Tx } from './transaction.ts';

function ofStop(entry: PendingRead): boolean {
  return entry.offWrite !== undefined || entry.intent === 'stopJob';
}

/** `missed`: the written line whose answer never came. */
export function dropQueue(t: Tx, missed: PendingRead, at: number, deps: ReducerDeps): void {
  const dropped = t.s.queue.filter((q) => !ofStop(q));
  t.set({ queue: t.s.queue.filter(ofStop) });
  deps.features.onPressDropped?.(t, dropped, missed, at);
}
