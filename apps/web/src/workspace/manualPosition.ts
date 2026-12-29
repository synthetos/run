import type { LiveView } from './model.ts';

export const POSITION_STALE = 'No status from the machine. Wait for it to answer.';

/** The worker invalidates XYZ on motion. Idle heartbeats need not repeat coordinates. */
export function positionReason(view: LiveView | null): string | null {
  const s = view?.message?.snapshot;
  if (!s) return null;
  return s.live.xyzAt === undefined || s.overlays.some(o => o === 'STALE' || o === 'LOST' || o === 'FAULT') ? POSITION_STALE : null;
}
