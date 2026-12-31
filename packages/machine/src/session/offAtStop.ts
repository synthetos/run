/**
 * Spindle off while a job waits at a stop. Where the board itself is at rest (a breakpoint, a tool change), its planner
 * is empty: `M5` and `M9` act at once, and the job is kept. Where the board holds its queue (M0, M1, a pause), it
 * answers `M5` and keeps it behind the hold, so the spindle turns until Resume (test board, 2026-12-31): there Spindle
 * off is Stop job. So it is when the board's state is not known.
 */
import type { Dialect } from '@synthetos/protocol';
import { restingStat } from './resting.ts';
import type { SessionState } from './types.ts';

/** The job waits at a stop, and the board is known to be at rest with nothing held: `M5` and `M9` alone are enough. */
export function offActsAtOnce(s: SessionState): boolean {
  if (s.base !== 'PROGRAM_PAUSED' || s.job?.phase === 'outputsOff' || s.motion !== null || s.overlays.length > 0) return false;
  const { stat, hold, vel } = s.live;
  return stat !== undefined && hold === 0 && vel === 0 && restingStat(s.dialect as Dialect, stat, hold);
}
