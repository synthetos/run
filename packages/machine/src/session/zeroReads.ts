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

/**
 * Read first: every press that starts motion or changes zero waits for these three, and for no other (SAFETY,
 * amendment 2026-11-07, "After a job ends"). `ofs` is the offset in force: the active system plus the G92 and the tool
 * length (@cite EN 450.07 to 450.09 cm_coords.c:87-97, :124, :862; always mm). `unit` comes before the offsets that are
 * printed in it.
 */
const ZERO_TOKENS: readonly string[] = ['unit', 'coor', 'ofs'];
const JOB_END_TOKENS: readonly string[] = [...ZERO_TOKENS, 'g92', 'g54', 'g55', 'g56', 'g57', 'g58', 'g59', 'dist', 'plan', 'admo'];

const allowed = (s: SessionState, tokens: readonly string[]) => tokens.filter((token) => isReadAllowed((s.dialect as Dialect).id, token));

export function jobEndTokens(s: SessionState): readonly string[] {
  return allowed(s, JOB_END_TOKENS);
}

function unread(s: SessionState, tokens: readonly string[]): boolean {
  const due = s.offsetsDue;
  // Without a dialect the board is being identified again, after a fault: nothing is read yet.
  return due !== undefined && (s.dialect === null || allowed(s, tokens).some((token) => (s.values[token]?.at ?? -1) < due));
}

/** Some of the reads after a job are still to come. */
export function offsetsUnread(s: SessionState): boolean {
  return unread(s, JOB_END_TOKENS);
}

/**
 * The three are being read. Only at rest with nothing wrong: otherwise a press is refused for that reason, and they
 * are read once it is over.
 */
export function zeroUnread(s: SessionState): boolean {
  return s.base.startsWith('IDLE_') && s.overlays.length === 0 && unread(s, ZERO_TOKENS);
}
