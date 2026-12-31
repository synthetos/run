/**
 * Stop job asks where the machine is before it sends M5 and M9, one read at a time. When the answer to a read was lost,
 * its next read waited for that answer's whole 2 s, with the spindle turning (test board, 2026-12-31: 1.34 s).
 *
 * So in the stop's hold and flush one read may go out past an older one that has been owed for `STOP_READ_WAIT_MS`.
 * The board answers reads in order: an answer to the later read shows that the older one is lost, and an older answer
 * that is only slow still counts. One read is passed at a time, so no more than two are owed. A line that writes is
 * never passed and never goes past: M5 still waits for the proof of rest.
 */
import { MOTION_LIMITS, POLL_TOKENS } from './motion/limits.ts';
import type { Expected, PendingRead, SessionState } from './types.ts';

const STOP_READ_WAIT_MS = 100;
const LAST_READ_WAIT_MS = 250;

interface ReadsTx { readonly s: SessionState; set(patch: Partial<SessionState>): void }

function stopping(s: SessionState): boolean {
  return s.motion?.reason === 'stopJob' && (s.motion.phase === 'hold' || s.motion.phase === 'flush');
}

/** Not the `home` read of Clear alarm: its owner has to learn that it got no answer. */
function passable({ purpose, token }: PendingRead): boolean {
  return purpose === 'modes' || purpose === 'liveness' || (purpose === 'poll' && POLL_TOKENS.includes(token));
}

/** The answers waited for, oldest first. In line mode those of job lines come apart and hold up nothing (H76). */
function waitedFor(s: SessionState): readonly Expected[] {
  return s.expected.filter((e) => !e.late && (e.purpose !== 'job' || s.footerRev !== 3));
}

/**
 * The last read of the cycle that may confirm the hold is waited for longer: `%` follows its answer, and a read asked
 * for in advance would be thrown away by it on the board.
 */
function waitFor(s: SessionState, slow: Expected): number {
  const last = s.motion?.phase === 'hold' && s.motion.confirmed === MOTION_LIMITS.confirmations - 1 && slow.token === POLL_TOKENS.at(-1);
  return last ? LAST_READ_WAIT_MS : STOP_READ_WAIT_MS;
}

/** At the press and at each tick of the stop: the read that has been waited for long enough may be passed. */
export function passSlowRead(t: ReadsTx, at: number): void {
  const [slow] = waitedFor(t.s);
  if (!stopping(t.s) || slow === undefined || !passable(slow) || at - (slow.writtenAt as number) < waitFor(t.s, slow)) return;
  t.set({ expected: t.s.expected.map((e) => (e === slow ? { ...e, passed: true as const } : e)) });
}

/**
 * The proof is complete and M5 is next: a read of a next cycle that is still owed is given up, so M5 does not wait for
 * its answer. That answer is taken as a late one and counts for nothing.
 */
export function giveUpPolls(t: ReadsTx): void {
  t.set({ expected: t.s.expected.map((e) => ({ ...e, late: e.late || unneeded(t.s, e) })) });
}

/**
 * A read of a poll cycle of a stop that is past its proof: also one that was still being written then. The reads that
 * settle a lost M5 (owedLines.ts) belong to no cycle: M9 and G90 need their answers.
 */
export function unneeded(s: SessionState, { cycle }: PendingRead): boolean {
  return s.motion?.reason === 'stopJob' && s.motion.phase === 'finish' && cycle !== undefined;
}

/** `next` may be written now: no answer is waited for, or it is a read of the stop and the only one owed may be passed. */
export function mayWrite(s: SessionState, next: PendingRead): boolean {
  const [owed, ...more] = waitedFor(s);
  if (owed === undefined) return true;
  return more.length === 0 && owed.passed === true && stopping(s) && passable(next);
}
