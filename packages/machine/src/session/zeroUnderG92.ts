/**
 * A zero that was set while a G92 stood on its axis (at a tool change, where the file's own G92 counts) is right only
 * while that G92 stands: TinyG works out `G10 L20` with the G92 in force. An M30, a G92.1, another G92 or a reset parts
 * them, and the zero is off by the shift. So it is kept as such (shiftedZeros.ts), and it is open, as after a restart
 * (openZeros.ts), as soon as the job has ended.
 *
 * Also when the G92 still stands: the next file may take it away or set another before its first cut. While the job
 * runs nothing changes: its file was checked with its own G92 (jobTravel.ts). Pure.
 */
import type { OpenZeros } from './liveState.ts';
import { mapped, ZERO_AXES } from './openZeros.ts';
import type { SessionState } from './types.ts';

/** Every zero that is open: those of the record, and those set under a G92 once no job runs. */
export function withShiftedZeros({ job, positionCount: { zeros, shifted } }: SessionState): OpenZeros {
  // By its own times: the page sees this too, and the firmware page holds no job control (firmwareBoundary.ts).
  const runs = job !== null && job.startedAt !== null && job.endedAt === null;
  if (shifted === undefined || runs) return zeros;
  return mapped(zeros, (now, axis, system) => now ?? (shifted[system]?.[axis] ? 'g92' : undefined));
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
