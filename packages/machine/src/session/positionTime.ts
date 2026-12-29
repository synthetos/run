import type { SessionState } from './types.ts';

type PositionState = Pick<SessionState, 'base' | 'live' | 'classification' | 'overlays'> & { readonly motion: unknown };

function suspect(s: PositionState): boolean {
  return s.overlays.some(o => o !== 'READ_ONLY' && o !== 'UNKNOWN' && o !== 'NEEDS_REVIEW');
}

export function heldAtRest(s: PositionState): boolean {
  return (s.base === 'HELD' || s.base === 'PROGRAM_PAUSED') && stationary(s, true) && !suspect(s);
}

/** A stationary board filters unchanged coordinates. Only extend an actual observation,
 * never the last idle report while motion is outstanding or the link is suspect. */
export function positionTime(s: PositionState, sample: number | undefined): number | undefined {
  if (sample === undefined || suspect(s)) return sample;
  const paused = s.base === 'HELD' || s.base === 'PROGRAM_PAUSED';
  if (!paused && (s.live.awaitingAxes !== undefined || s.motion || !['CONNECTED_UNKNOWN', 'IDLE_HOMED', 'IDLE_UNHOMED'].includes(s.base))) return sample;
  if (!stationary(s, paused)) return sample;
  // Inbound stamps lastRxAt before merging any coordinates from that same reply.
  return s.live.lastRxAt;
}

function stationary(s: PositionState, paused: boolean): boolean {
  const { machineClass, vel, hold } = s.live;
  const ended = s.classification?.dialectId === 'tinyg-en' && machineClass === 'programStop' && hold === 0;
  const stopped = paused && (machineClass === 'held' || machineClass === 'programStop');
  return vel === 0 && (stopped || ended || machineClass === 'idle' || machineClass === 'end');
}
