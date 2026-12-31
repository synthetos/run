/**
 * Stop job asks where the machine is before it sends M5 and M9, one read at a time. When the answer to a read was lost,
 * its next read waited for that answer's whole 2 s, with the spindle turning (test board, 2026-12-31: 1.34 s).
 *
 * So in the stop's hold and flush one read may go out past an older one that has been owed for `STOP_READ_WAIT_MS`.
 * The board answers reads in order: an answer to the later read shows that the older one is lost, and an older answer
 * that is only slow still counts. One read is passed at a time, so no more than two are owed. A line that writes is
 * never passed and never goes past: M5 still waits for the proof of rest.
 */
import { POLL_TOKENS } from './motion/limits.ts';
import type { Expected, PendingRead, SessionState } from './types.ts';

const STOP_READ_WAIT_MS = 100;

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

/** At the press and at each tick of the stop: the read that has been waited for long enough may be passed. */
export function passSlowRead(t: ReadsTx, at: number): void {
  const [slow] = waitedFor(t.s);
  if (!stopping(t.s) || slow === undefined || !passable(slow) || at - (slow.writtenAt as number) < STOP_READ_WAIT_MS) return;
  t.set({ expected: t.s.expected.map((e) => (e === slow ? { ...e, passed: true as const } : e)) });
}

/** `next` may be written now: no answer is waited for, or it is a read of the stop and the only one owed may be passed. */
export function mayWrite(s: SessionState, next: PendingRead): boolean {
  const [owed, ...more] = waitedFor(s);
  if (owed === undefined) return true;
  return more.length === 0 && owed.passed === true && stopping(s) && passable(next);
}
