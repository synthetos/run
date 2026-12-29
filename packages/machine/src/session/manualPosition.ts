import type { SessionState } from './types.ts';

/** Unchanged coordinates are filtered. Motion and link discontinuities retire the sample. */
export function freshPosition(s: SessionState): boolean {
  return s.live.xyzAt !== undefined && !s.overlays.some(o => o === 'STALE' || o === 'LOST' || o === 'FAULT');
}
