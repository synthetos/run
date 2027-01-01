/**
 * A zero that was set while a G92 stood on its axis (at a tool change, where the file's own G92 counts) is right only
 * while that G92 stands: TinyG works out `G10 L20` with the G92 in force. An M30, a G92.1 or a reset takes the G92 away
 * and moves the zero by it. So the G92 is kept with the zero (shiftedZeros.ts), and the zero is open, as after a restart
 * (openZeros.ts), whenever the board does not show that same G92.
 *
 * Nothing waits for the moment it goes: what is open is worked out from the last read. While a job runs, its file was
 * checked with its own G92, and nothing changes. Pure.
 */
import type { OpenZeros } from './liveState.ts';
import { mapped, ZERO_AXES } from './openZeros.ts';
import { g92On } from './shiftedZeros.ts';
import type { SessionState } from './types.ts';

/** The board prints three decimals, in the units of the moment: two prints of one G92 differ by less, mm. */
const SAME_MM = 0.03;

/**
 * Whether the zero does not stand where it was set. Not asked in a running job. At a tool change only of the zero that
 * was set there, and only when both are known: Resume itself refuses what was not read (jobTravel.ts).
 */
function gone(s: SessionState, system: number, kept: number | null, stands: number | null): boolean {
  const known = kept !== null && stands !== null;
  const differs = !known || Math.abs(kept - stands) > SAME_MM;
  const { job } = s;
  // By its own times: the page sees this too, and the firmware page holds no job control (firmwareBoundary.ts).
  const runs = job !== null && job.startedAt !== null && job.endedAt === null;
  if (job?.phase !== 'toolChange') return !runs && differs;
  return known && differs && (job.toolChange?.zeroed ?? system) === system;
}

/** Every zero that is open: those of the record, and those whose G92 does not stand any more. */
export function withShiftedZeros(s: SessionState): OpenZeros {
  const { zeros, shifted } = s.positionCount;
  if (shifted === undefined) return zeros;
  return mapped(zeros, (now, axis, system) => {
    const kept = shifted[system]?.[axis];
    if (now !== undefined || kept === undefined) return now;
    return gone(s, system, kept, g92On(s, axis)) ? 'g92' : undefined;
  });
}

/** "Work zero set for Z" is not said any more once that zero is open. */
export function zeroNotices(s: SessionState, notices: SessionState['notices']): SessionState['notices'] {
  const zeroed = notices.change?.zeroed;
  if (zeroed === undefined) return notices;
  const open = withShiftedZeros(s)[zeroed.system];
  if (!ZERO_AXES.some((axis) => zeroed.axes.includes(axis) && open?.[axis] === 'g92')) return notices;
  const { change: _said, ...others } = notices;
  return others;
}
