/**
 * Where zero is after a job: its own G10, G92, G54..G59 or M2/M30 can change it without a read. `offsetsDue` is the end
 * of the last job on this connection (jobOffsets.ts); a value read before it says nothing about zero now. It outlives
 * the job, so an unloaded file does not make old values good again.
 *
 * Pure.
 */
import type { Dialect } from '@synthetos/protocol';
import { isReadAllowed } from '@synthetos/schema';
import { activeSystem } from './motion/model.ts';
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
/** After that the reads are asked for again at most this often, ms. */
const AGAIN_MS = 5000;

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

/** After the second try: the board was heard from this long after the last lost answer. A silent board is not asked. */
const heardAgain = (s: SessionState): boolean => (s.live.lastRxAt as number) - (s.offsetsMissedAt as number) >= AGAIN_MS;

/** Some of the reads after a job are still to come, and may be asked for now. */
export function offsetsUnread(s: SessionState): boolean {
  return unread(s).length > 0 && (!givenUp(s) || heardAgain(s));
}

/**
 * What the zero of the open file is made of besides `ofs`, when it cuts in a system the board is not in: that system's
 * offset, the one of the board's own system, and the G92 (apps/web cutZero.ts).
 */
function fileTokens(s: SessionState): readonly string[] {
  const own = activeSystem(s);
  const cuts = (s.job?.report?.zeros ?? []).flatMap(({ system }) => (system === null ? [] : [Number(system.slice(1)) - 53]));
  if (cuts.every((system) => system === own)) return [];
  return ['g92', ...[...cuts, own].filter((system) => system !== null).map((system) => `g${String(53 + system)}`)];
}

/** After the second try: the reads without an answer that neither a press nor Start waits for. */
export function unanswered(s: SessionState): readonly string[] {
  return givenUp(s) ? unread(s).filter((token) => !ZERO_TOKENS.includes(token) && !fileTokens(s).includes(token)) : [];
}

function waitFor(s: SessionState, tokens: readonly string[]): 'read' | 'silent' | null {
  if (!s.base.startsWith('IDLE_') || s.overlays.length > 0 || !unread(s).some((token) => tokens.includes(token))) return null;
  return givenUp(s) ? 'silent' : 'read';
}

/**
 * `read`: the three are being read. `silent`: one of them got no answer twice; it is asked for again every few seconds
 * while the board is heard from, and a new connection or the check of a file reads it too. Only at rest with nothing
 * wrong: otherwise a press is refused for that reason.
 */
export const zeroUnread = (s: SessionState): 'read' | 'silent' | null => waitFor(s, ZERO_TOKENS);

/** The same for the rest of the open file's zero, which Start alone waits for (startReads.ts). */
export const fileZeroUnread = (s: SessionState): 'read' | 'silent' | null => waitFor(s, fileTokens(s));
