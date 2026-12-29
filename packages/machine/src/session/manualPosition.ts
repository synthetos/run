import type { SessionState } from './types.ts';

/** Unchanged coordinates are filtered. Motion and link discontinuities retire the sample. */
export function freshPosition(s: SessionState): boolean {
  // withPositionValidity clears xyzAt on every STALE, LOST or FAULT transition.
  return s.live.xyzAt !== undefined;
}
