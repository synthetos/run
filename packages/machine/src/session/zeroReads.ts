/**
 * Where zero is after a job: its own G10, G92, G54..G59 or M2/M30 can change it without a read. `offsetsDue` is the end
 * of the last job on this connection (jobOffsets.ts); a value read before it says nothing about zero now. It outlives
 * the job, so an unloaded file does not make old values good again.
 *
 * Pure.
 */
import type { Dialect } from '@synthetos/protocol';
import { isReadAllowed } from '@synthetos/schema';
import type { SessionState } from './types.ts';

/** `unit` first: g92 and g54..g59 are printed in it. */
const SYSTEM: readonly string[] = ['unit', 'coor'];

const JOB_END_TOKENS: readonly string[] = [...SYSTEM, 'ofs', 'g92', 'g54', 'g55', 'g56', 'g57', 'g58', 'g59', 'dist', 'plan', 'admo'];

/** `system`: not even the active coordinate system is known again. `offsets`: some of the offsets are not. */
export type OffsetsUnread = 'system' | 'offsets';

export function jobEndTokens(s: SessionState): readonly string[] {
  return JOB_END_TOKENS.filter((token) => isReadAllowed((s.dialect as Dialect).id, token));
}

export function offsetsUnread(s: SessionState): OffsetsUnread | null {
  const due = s.offsetsDue;
  if (due === undefined) return null;
  // Being identified again, after a fault: nothing is read yet.
  if (s.dialect === null) return 'system';
  const unread = jobEndTokens(s).filter((token) => (s.values[token]?.at ?? -1) < due);
  if (unread.length === 0) return null;
  return unread.some((token) => SYSTEM.includes(token)) ? 'system' : 'offsets';
}
