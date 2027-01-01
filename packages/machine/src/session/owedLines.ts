/**
 * A G-code line that got no answer in time stays owed: its answer may still come, and is never taken for a later
 * line's. When it never comes, the next line's answer would go to it, that line would time out in turn, and so on
 * without end. So before another G-code line is written, the board is asked whether it still has the first one.
 *
 * The answer to one read does not show that: in line mode the board answers reads before a G-code line that waits.
 * A line waits only while the planner is full or a cycle runs. Two complete polls at rest, asked after the line was
 * given up, show that the board had nothing to wait for and read on: it has no older line left, and the answer is lost.
 *
 * Reads have their own way (reducers/lateReads.ts). Nothing here happens before an answer was missed.
 */
import { mapStat, type Dialect } from '@synthetos/protocol';
import type { Expected, PendingRead, PolledValues, SessionState } from './types.ts';

const POLLS_AT_REST = 2;

/** The reads of one poll, in order; undefined in a session that cannot move the machine, which writes no G-code. */
type PollTokens = readonly string[] | undefined;

interface LinesTx { readonly s: SessionState; set(patch: Partial<SessionState>): void }

/** A data line (G-code): a job line or a motion line. Control lines are JSON (`{...}`). */
export function isDataLine(e: PendingRead): boolean {
  return e.purpose === 'job' || ((e.purpose === 'motion' || e.purpose === 'probeZ') && e.token === 'gc');
}

/** The oldest G-code line that was given up and may still be answered. */
export function lineGivenUp(s: SessionState): Expected | undefined {
  return s.expected.find((e) => e.late && isDataLine(e));
}

/** The polls that settle a line given up; none when no such line is owed. */
export function settlingPolls(s: SessionState, tokens: PollTokens): PendingRead[] {
  if (tokens === undefined || lineGivenUp(s) === undefined) return [];
  return Array.from({ length: POLLS_AT_REST }, () => tokens.map((token) => ({ token, purpose: 'poll' as const }))).flat();
}

/** The next line to write is G-code and an older one is not settled: the polls go ahead of it, once for each line. */
export function settleBefore(t: LinesTx, tokens: PollTokens): void {
  const [next, ...rest] = t.s.queue;
  if (next === undefined || !isDataLine(next) || next.settled) return;
  const polls = settlingPolls(t.s, tokens);
  if (polls.length > 0) t.set({ queue: [...polls, { ...next, settled: true }, ...rest] });
}

/**
 * An answer was missed. A G-code line that nothing else follows is settled at once, so that the next press finds the
 * link in order. When a poll was missed too, the lines that wait go out without another try: a stop must not wait on.
 */
export function onAnswerMissed(t: LinesTx, missed: PendingRead, tokens: PollTokens): void {
  if (isDataLine(missed) && t.s.motion === null && !t.s.queue.some(isDataLine)) {
    t.set({ queue: [...t.s.queue, ...settlingPolls(t.s, tokens)] });
  }
  if (missed.purpose === 'poll' && lineGivenUp(t.s) !== undefined) {
    t.set({ queue: t.s.queue.map((q) => ({ ...q, settled: true })) });
  }
}

/** A poll cycle was answered (null: not all of it). The second one at rest in a row drops the lines given up before it. */
export function onPollAnswered(t: LinesTx, p: PolledValues | null): void {
  if (lineGivenUp(t.s) === undefined) return;
  const rest = p !== null && readsOn(t.s, p);
  const counted = t.s.expected.map((e) => ({ ...e, restPolls: rest && e.late ? (e.restPolls ?? 0) + 1 : 0 }));
  // An empty planner settles reply order, not the stop. Keep the fault barrier until a verified flush.
  if (counted.some(e => e.stopBarrier && e.restPolls >= POLLS_AT_REST && isDataLine(e))) {
    t.set({ unflushedLossEpoch: t.s.epoch });
  }
  t.set({ expected: counted.filter((e) => e.restPolls < POLLS_AT_REST || !isDataLine(e)) });
}

/**
 * Nothing keeps the board from reading its next G-code line: no cycle, no motion, and room in the planner. The planner
 * need not be empty: `plannerHeadroom` free buffers (12 on edge-next) let the board read on. At an M0 the M5 and M9 it
 * accepted wait there until Resume.
 */
function readsOn(s: SessionState, p: PolledValues): boolean {
  const dialect = s.dialect as Dialect; // G-code goes only to a classified board
  return ['idle', 'end', 'programStop'].includes(mapStat(dialect, p.stat)) && p.vel === 0 && p.qr >= dialect.limits.plannerHeadroom;
}
