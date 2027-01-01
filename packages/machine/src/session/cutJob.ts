/**
 * A job that this browser started on this board and never saw end (H71; bench 201, 2026-12-31, P1-1).
 *
 * The board cannot say so itself: once its queue has run out it reports stat 3 with an empty planner, as after any
 * finished move, with the tool where the last line left it and the spindle still on. So the worker keeps a record per
 * board (jobRecords.ts) and hands it to Connect. Such a connect is UNKNOWN, and because the machine did move after
 * the page stopped, "It hasn't moved" (`positionVerify`) cannot end it: only a homing or Set position does.
 * One kind did not move after it: a job whose fault was acknowledged, found again as it was left (restNote.ts).
 * Nothing here stops the spindle or moves anything.
 *
 * Pure functions over the reducer's transition.
 */
import { homeRecordKey } from './homedAxes.ts';
import { keptNote, onlyAsked, samePlace } from './restNote.ts';
import type { SessionState } from './types.ts';

interface CutJobTx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

/** The board is identified: raise UNKNOWN when its last job was cut off. */
export function recallCutJob(t: CutJobTx & { requirePositionCheck(): void }): void {
  if (t.s.interruptedJobs?.has(homeRecordKey(t.s.identity)) !== true) return;
  t.set({ live: { ...t.s.live, interruptedJob: true } });
  t.requirePositionCheck();
}

/** The board has run on since a page saw it at rest. When it also stands there still, only the question is left. */
export function foundAtRest(t: CutJobTx): void {
  const note = keptNote(t.s);
  if (note !== null && onlyAsked(t.s) && samePlace(note, t.s.live)) settleCutJob(t);
}

/** The position is established again, by the switches or by hand: the cut-off job no longer matters. */
export function settleCutJob(t: CutJobTx): void {
  if (!t.s.live.interruptedJob) return;
  const { interruptedJob: _settled, ...live } = t.s.live;
  const interruptedJobs = new Map(t.s.interruptedJobs);
  interruptedJobs.delete(homeRecordKey(t.s.identity));
  t.set({ live, interruptedJobs });
}
