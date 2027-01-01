/**
 * The work zero the open file cuts from (its own system's, cutZero.ts) in machine mm, while connected and the machine position is established (homed or set,
 * and trusted), else null (OD-28: "Use the machine's work zero"). The Run view keeps it from the status reports;
 * Place job, the scene and Run's zero check read it. It is a session fact: never saved in a job, and never written
 * to the board. Report rounding (machine minus work position) does not move it (useLivePlacement's steadyZero).
 */
import { computed, signal } from '@preact/signals';
import type { Vec3 } from '@synthetos/gcode-view';
import { PLANNED_FRAME, type LivePathFrame } from '../preview/pathFrame.ts';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { positionEstablished, type LiveReport } from '../preview/livePlacement.ts';
import { liveFrame } from '../preview/sceneModel.ts';
import { steadyZero } from '../preview/useLivePlacement.ts';

export const liveWorkZero = signal<{ readonly x: number; readonly y: number; readonly z: number } | null>(null);

// G92 in the executing file can put its path origin away from the work origin.
const adjustment = signal(PLANNED_FRAME.toPath);
export const liveCutZero = computed(() => {
  const p = liveWorkZero.value;
  const [x, y, z] = adjustment.value;
  return p && { x: p.x - x, y: p.y - y, z: p.z - z };
});

/** The established work zero of a status report, or null. */
export function establishedZero(live: LiveReport | null): { readonly x: number; readonly y: number; readonly z: number } | null {
  if (live === null || !positionEstablished(live)) return null;
  const f = liveFrame(live);
  return f === null ? null : { x: f.zero[0], y: f.zero[1], z: f.zero[2] };
}

/**
 * Keeps `liveWorkZero` from the board's reports (the Run view mounts it); returns the zero. `shift` leads from the
 * system the board is in to the one the open file cuts in (cutZero.ts cutShift).
 */
export function useLiveWorkZero(live: LiveReport | null, path: LivePathFrame = PLANNED_FRAME, shift: Vec3 = PLANNED_FRAME.toPath): { readonly x: number; readonly y: number; readonly z: number } | null {
  const next = establishedZero(live);
  const held = useRef<Vec3 | null>(null);
  held.current = steadyZero(held.current, next === null ? null : [next.x + shift[0], next.y + shift[1], next.z + shift[2]]);
  const h = held.current;
  const zero = h === null ? null : { x: h[0], y: h[1], z: h[2] };
  useLayoutEffect(() => {
    adjustment.value = path.toPath;
    liveWorkZero.value = zero;
  }, [h?.[0], h?.[1], h?.[2], h === null, ...path.toPath]);
  useLayoutEffect(() => () => { liveWorkZero.value = null; }, []);
  return zero;
}
