import type { SessionState } from './types.ts';

/** Same clock and limit as the DRO. A heartbeat or partial coordinate is insufficient. */
export function freshPosition(s: SessionState, at: number): boolean {
  const sample = s.live.xyzAt;
  return sample !== undefined && at >= sample && at - sample < s.link.silenceMs;
}
