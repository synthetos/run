import { positionTime } from './positionTime.ts';
import type { SessionState } from './types.ts';

/** Same clock and limit as the DRO. Never extend a partial XYZ update. */
export function freshPosition(s: SessionState, at: number): boolean {
  const { xyzAt, mpoAt } = s.live;
  const sample = xyzAt === mpoAt ? positionTime(s, xyzAt) : xyzAt;
  return sample !== undefined && at >= sample && at - sample < s.link.silenceMs;
}
