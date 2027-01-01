/**
 * A job ended in a fault, the fault was acknowledged, and the page went before "Has the machine moved?" was answered
 * (RL-1). The board was at rest then, so the browser keeps with the job's record where it stood and how long it had
 * been on. When the next page finds the same board still counting, at the same place, nothing moved it since: the
 * question is asked again with both answers. It is never answered here.
 */
import { homeRecordKey } from './homedAxes.ts';
import type { LiveState, RestNote } from './liveState.ts';
import type { SessionState } from './types.ts';

/** The board prints three decimals, mm. */
const SAME = 0.0015;
const AXES = ['x', 'y', 'z', 'a'] as const;

/** The machine rests and only the position question is open. */
export function onlyAsked({ base, overlays }: SessionState): boolean {
  return base === 'CONNECTED_UNKNOWN' && overlays.length === 1 && overlays[0] === 'UNKNOWN';
}

/** Where the board rests, once it was read again after the acknowledgement and its count is proven; else null. */
export function restNote(s: SessionState): RestNote | null {
  const { up, at, check } = s.positionCount;
  const { mpo, interruptedHome, interruptedJob } = s.live;
  if (!onlyAsked(s) || s.reports.phase !== 'done' || s.motion !== null || interruptedHome !== undefined || interruptedJob === true) return null;
  // A board without an id cannot be found again.
  if (up === undefined || at === undefined || check !== undefined || homeRecordKey(s.identity).trim() === '') return null;
  return { up, at, mpo };
}

/** What an earlier page kept of this board, by this session's clock. */
export function keptNote(s: SessionState): RestNote | null {
  return s.interruptedJobs?.get(homeRecordKey(s.identity)) ?? null;
}

/** Every axis stands where it stood. */
export function samePlace(note: RestNote, { mpo, xyzAt }: LiveState): boolean {
  return xyzAt !== undefined && AXES.every((axis) => mpo[axis] === note.mpo[axis] || Math.abs((mpo[axis] as number) - (note.mpo[axis] as number)) < SAME);
}
