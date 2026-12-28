import type { Axis, MotionModel } from './types.ts';
import { moveSeconds } from './duration.ts';

/** Most sub-segments one line may become. Beyond this the move is a preflight block. */
export const MAX_SEGMENTS = 10_000;

/**
 * Shortest sub-segment (mm, chord in the arc plane for arcs). Far above the
 * rounding step, so a sub-arc can never round to coincident endpoints, which
 * EN would run as a full circle (@cite EN plan_arc.c:343-350).
 */
export const MIN_SEGMENT_MM = 0.01;

export interface MoveTiming {
  readonly feedMmPerMin: number | null;
  readonly totalSeconds: number;
  readonly motion: MotionModel;
}

export interface Segment {
  /** Axis (and, for arcs, offset) words of this sub-segment, e.g. `X10.5`. */
  readonly words: readonly string[];
  /** Firmware planner length (mm and degrees mixed); for the time estimate only. */
  readonly plannerLength: number;
  /** True upper bound on physical travel, mm, or null when it cannot be bounded. */
  readonly boundMm: number | null;
  readonly seconds: number;
}

export type SplitResult =
  | { readonly kind: 'ok'; readonly segments: readonly Segment[] }
  | { readonly kind: 'impossible'; readonly detail: string };

/**
 * Sub-segments are sized against this fraction of the ceiling, so a line the
 * sanitiser wrote is never re-split when its own output is sanitised again
 * (T-S1 idempotence) however the floating-point arithmetic rounds.
 */
export const SPLIT_BUDGET = 0.999;

/** Apply the same ceiling and axis limits to linear segments and helical sub-arcs. */
export function splitTiming({ feedMmPerMin, totalSeconds, motion }: MoveTiming, moving: readonly Axis[]) {
  const budget = motion.ceilingSeconds * SPLIT_BUDGET;
  return {
    budget,
    minimum: Math.ceil(totalSeconds / budget),
    duration: (length: number) => moveSeconds(moving, length, feedMmPerMin, motion),
  };
}
