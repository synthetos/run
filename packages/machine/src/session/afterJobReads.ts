/**
 * A press right after a job goes before the reads that follow it (jobOffsets.ts, overrides/reducer.ts): 21 reads, one
 * at a time, would hold it up by a third of a second on a slow link.
 *
 * The reads not sent yet are dropped, not moved behind the press: g92 and g54..g59 are printed in the units read just
 * before them, and a jog changes the units. They are taken again as a whole once the motion is over.
 *
 * Pure.
 */
import { startsMotion } from './connectionReads.ts';
import type { JobTx } from './jobState.ts';
import { OVERRIDE_TOKENS } from './overrides/model.ts';
import type { PendingRead, SessionIntent } from './types.ts';

const OVERRIDES: ReadonlySet<string> = new Set(OVERRIDE_TOKENS);

/** Called once the request was handled: `t.s.motion` says whether the press was taken. */
export function goBeforeReads(t: JobTx, request: SessionIntent, wasMoving: boolean): void {
  if (wasMoving || t.s.motion === null || !startsMotion(request)) return;
  // Set zero reads its offset back, printed in the board's units: that one read stays before it.
  const stays = (q: PendingRead) => q.afterJob === true ? request.intent === 'setWorkZero' && q.token === 'unit'
    : q.purpose !== 'request' || !OVERRIDES.has(q.token);
  const queue = t.s.queue.filter(stays);
  if (queue.length === t.s.queue.length) return;
  const offsets = t.s.queue.some((q) => q.afterJob === true);
  t.set({ queue });
  if (!offsets || t.s.job === null) return;
  const { offsetsReread: _again, ...job } = t.s.job;
  t.set({ job });
}
