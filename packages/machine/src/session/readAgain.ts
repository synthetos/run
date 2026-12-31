/**
 * Asks for a value again after a read of it got no answer.
 *
 * Answers carry no number of their own: the oldest read of that name takes the next one (reducers/answers.ts). When
 * the board never got the first read, the second one's answer goes to the first, the second times out in turn, and so
 * on without end. A read of another name goes ahead: its answer shows that everything before it is lost.
 */
import { POLL_TOKENS } from './motion/limits.ts';
import type { PendingRead, SessionState } from './types.ts';

export function readAgain(s: SessionState, reads: readonly PendingRead[]): readonly PendingRead[] {
  const late = new Set(s.expected.filter((e) => e.late).map((e) => e.token));
  if (!reads.some((r) => late.has(r.token))) return reads;
  const token = POLL_TOKENS.find((name) => !late.has(name));
  return token === undefined ? reads : [{ token, purpose: 'liveness' }, ...reads];
}
