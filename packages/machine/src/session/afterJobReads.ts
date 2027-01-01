/**
 * A press right after a job waits for the three reads that say where zero is (connectionReads.ts) and goes before the
 * others (jobOffsets.ts, overrides/reducer.ts): 21 reads, one at a time, would hold it up by a third of a second on a
 * slow link.
 *
 * The reads not sent yet are dropped, not moved behind the press: g92 and g54..g59 are printed in the units read just
 * before them, and a jog changes the units. They are taken again as a whole once it is over.
 *
 * Pure.
 */
import { isStart } from './connectionReads.ts';
import type { JobTx } from './jobState.ts';
import { OVERRIDE_TOKENS } from './overrides/model.ts';
import type { PendingRead, SessionIntent, SessionState } from './types.ts';

const OVERRIDES: ReadonlySet<string> = new Set(OVERRIDE_TOKENS);
const stays = (q: PendingRead): boolean => q.afterJob !== true && (q.purpose !== 'request' || !OVERRIDES.has(q.token));
/** A motion, or the line that switches the spindle or coolant on. */
const taken = (s: SessionState): boolean => s.motion !== null || s.queue.some((q) => q.intent === 'spindleOn');

/**
 * Start goes before them too: something else is still queued, or not answered yet. A single read on its way does not
 * count: its answer comes before Start's own reads go out, and Start decides with those (R3).
 */
export function otherLinesWait(s: SessionState): boolean {
  const sent = [...s.expected.filter((e) => !e.late), ...(s.writing === null ? [] : [s.writing])];
  return s.queue.some(stays) || sent.some((e) => e.purpose !== 'request' && stays(e));
}

/** Called once the request was handled. */
export function goBeforeReads(t: JobTx, request: SessionIntent, wasMoving: boolean): void {
  if (wasMoving || !isStart(request) || !taken(t.s)) return;
  const queue = t.s.queue.filter(stays);
  if (queue.length < t.s.queue.length) t.set({ queue });
}
