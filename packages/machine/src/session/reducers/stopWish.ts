/**
 * Stop job or Spindle off pressed while the board is still identified or read (SAFETY §4.4). `!` goes out at once, as
 * for any board that is not classified yet. If the board is then classified, the rest of the stop follows, once. The
 * wish ends with the connection, and with a board reset, which has turned everything off.
 */
import type { SessionIntent } from '../types.ts';
import type { ReducerDeps } from './deps.ts';
import type { Tx } from './transaction.ts';

export function noteStopWish(t: Tx, intent: SessionIntent['intent']): void {
  if (intent !== 'feedhold' && (t.s.base === 'IDENTIFYING' || t.s.base === 'READING')) t.set({ stopWanted: true });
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
