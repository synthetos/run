import type { SessionState } from './types.ts';

type PositionState = Pick<SessionState, 'live' | 'overlays'>;

function suspect(s: PositionState): boolean {
  return s.overlays.some(o => o !== 'READ_ONLY' && o !== 'UNKNOWN' && o !== 'NEEDS_REVIEW');
}

/** A dwell, hold or preamble can be silent until the next watchdog enquiry. */
export function stationaryDisplay(s: PositionState): boolean {
  return s.live.vel === 0 && !suspect(s);
}

/** Display only. A filtered, stationary position remains current between
 * watchdog replies. Once moving, unrelated replies cannot renew it. */
export function positionTime(s: PositionState, sample: number | undefined): number | undefined {
  if (sample === undefined || suspect(s)) return sample;
  if (s.live.vel === 0) return s.live.lastRxAt;
  return Math.max(sample, s.live.lastRestAt ?? sample);
}
