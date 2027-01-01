import type { SessionState } from '../types.ts';

// Older builds can restart at the previous speed after a feedhold and flush.
export const PHONE_MOTION_MIN_FB = 450.09;

export function phoneMotionBuild(s: SessionState): boolean {
  const fb = s.identity?.fb;
  return typeof fb === 'number' && Number.isFinite(fb) && Math.round(fb * 100) >= Math.round(PHONE_MOTION_MIN_FB * 100);
}
