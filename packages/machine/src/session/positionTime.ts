import { dialectById } from '@synthetos/protocol';
import type { SessionState } from './types.ts';

type PositionState = Pick<SessionState, 'base' | 'live' | 'overlays' | 'classification'>;

function suspect(s: PositionState): boolean {
  return s.overlays.some(o => o !== 'READ_ONLY' && o !== 'UNKNOWN' && o !== 'NEEDS_REVIEW');
}

/** A dwell, hold or preamble can be silent until the next watchdog enquiry. */
export function stationaryDisplay(s: PositionState): boolean {
  if (suspect(s)) return false;
  // A finished HOLD during a dwell keeps the preceding segment's velocity.
  const id = s.classification?.dialectId;
  if (id && s.live.hold !== undefined && dialectById(id)?.hold[s.live.hold] === 'HOLD') return true;
  // A zero carried over from idle is not evidence of a dwell during motion.
  return s.live.vel === 0 && (s.live.pushedInMotion === true || !['RUNNING', 'JOGGING', 'HOMING'].includes(s.base));
}

/** Display only. A filtered, stationary position remains current between
 * watchdog replies. Once moving, unrelated replies cannot renew it. */
export function positionTime(s: PositionState, sample: number | undefined): number | undefined {
  if (sample === undefined || suspect(s)) return sample;
  if (stationaryDisplay(s)) return s.live.lastRxAt;
  return Math.max(sample, s.live.lastRestAt ?? sample);
}
