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
 * printed in it. `g59` is the last, as it always was: once it is in, a stopped job's file is being checked again.
 */
const ZERO_TOKENS: readonly string[] = ['unit', 'coor', 'ofs'];
const JOB_END_TOKENS: readonly string[] = [...ZERO_TOKENS, 'g92', 'dist', 'plan', 'admo', 'g54', 'g55', 'g56', 'g57', 'g58', 'g59'];

/** A lost answer gets one new try at once. */
const TRIES = 2;

export function jobEndTokens(s: SessionState): readonly string[] {
  return JOB_END_TOKENS.filter((token) => isReadAllowed((s.dialect as Dialect).id, token));
}

/** Without a dialect the board is being identified again, after a fault: nothing is read yet. */
function unread(s: SessionState): readonly string[] {
  const due = s.offsetsDue;
  if (due === undefined) return [];
  return s.dialect === null ? JOB_END_TOKENS : jobEndTokens(s).filter((token) => (s.values[token]?.at ?? -1) < due);
}

const givenUp = (s: SessionState): boolean => (s.offsetsMissed as number) >= TRIES;

/** After the second try the reads are asked for once more, when the board is next heard from. */
const heardAgain = (s: SessionState): boolean => s.offsetsMissed === TRIES && (s.live.lastRxAt as number) > (s.offsetsMissedAt as number);

/** Some of the reads after a job are still to come, and may be asked for now. */
export function offsetsUnread(s: SessionState): boolean {
  return unread(s).length > 0 && (!givenUp(s) || heardAgain(s) || s.offsetsAgain === true);
}

/** A press was refused because the zero is not known (`silent`): the reads go out once again, unless they are under way. */
export function askAgain(s: SessionState): Pick<SessionState, 'offsetsAgain'> {
  const underWay = [...s.queue, s.writing, ...s.expected.filter((e) => !e.late)].some((q) => q?.afterJob);
  return { offsetsAgain: !underWay };
}

/** After the second try: the reads without an answer that no press waits for. */
export function unanswered(s: SessionState): readonly string[] {
  return givenUp(s) ? unread(s).filter((token) => !ZERO_TOKENS.includes(token)) : [];
}

/**
 * `read`: the three are being read. `silent`: one of them got no answer twice; it is asked for once more when the
 * board is heard from, and again at each press refused for it; a new connection or the check of a file reads it too. Only at rest with nothing wrong: otherwise a press is refused for that reason.
 */
export function zeroUnread(s: SessionState): 'read' | 'silent' | null {
  if (!s.base.startsWith('IDLE_') || s.overlays.length > 0 || !unread(s).some((token) => ZERO_TOKENS.includes(token))) return null;
  return givenUp(s) ? 'silent' : 'read';
}
