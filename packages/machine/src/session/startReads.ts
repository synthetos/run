/**
 * What Start waits for: the reads every press that starts motion waits for (connectionReads.ts), and for a file that
 * cuts in a system the board is not in, the offsets its zero is made of (zeroReads.ts). A change of zero that is still
 * being checked is a wait too. Start is refused meanwhile, never kept for later; the page has it off (pressWait.ts).
 *
 * Pure.
 */
import { connectionReads, type ReadsRunning } from './connectionReads.ts';
import type { SessionState } from './types.ts';
import { fileZeroUnread } from './zeroReads.ts';

export function startReads(s: SessionState): ReadsRunning | null {
  return connectionReads(s) ?? (s.motion?.op === 'change' ? 'read' : fileZeroUnread(s));
}
