/**
 * Asks for a value again after a read of it got no answer in time.
 *
 * Answers carry no number of their own. The board answers in the order the lines were written, and an answer goes to
 * the oldest line it fits (answers.ts), so that a late one is never taken for a new value. When the first answer never
 * comes, the second one would go to the first line, the second line would time out in turn, and so on without end. So
 * a read of another name goes ahead: its answer shows that every line before it is lost (`consumeOwed`).
 */
import { isReadAllowed } from '@synthetos/schema';
import type { Expected, PendingRead, SessionState } from '../types.ts';

/** Any answer will do; the first that is not itself owed is asked for. */
const OTHERS: readonly string[] = Object.freeze(['stat', 'qr', 'vel', 'hold', 'unit']);

/** The read to write before `next`, or undefined when no line of its name is owed. */
export function readAhead(s: SessionState, next: PendingRead, isDataEntry: (e: Expected) => boolean): PendingRead | undefined {
  const { dialect } = s;
  // G-code lines are answered apart from the reads in line mode: no read says anything about them.
  if (dialect === null || isDataEntry({ ...next, late: false })) return undefined;
  const owed = new Set(s.expected.filter((e) => !isDataEntry(e)).map((e) => e.token));
  if (!owed.has(next.token)) return undefined;
  const token = OTHERS.find((name) => !owed.has(name) && isReadAllowed(dialect.id, name));
  return token === undefined ? undefined : { token, purpose: 'liveness' };
}
