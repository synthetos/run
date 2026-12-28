import type { Axis } from './types.ts';
import { MAX_SEGMENTS, MIN_SEGMENT_MM, splitTiming, type MoveTiming, type Segment, type SplitResult } from './split-timing.ts';
import { decimalsIn, formatNumber, roundTo } from './duration.ts';

export const ROTARY: ReadonlySet<Axis> = new Set<Axis>(['A', 'B', 'C']);

// ---------------------------------------------------------------------------
// Straight moves
// ---------------------------------------------------------------------------

/** One axis of a straight move, in the units the line is written in. */
export interface LinearAxis {
  readonly axis: Axis;
  /** Program value of the start, needed only for absolute moves. */
  readonly start: number;
  /** Program-unit delta of the whole move. */
  readonly delta: number;
  /** The word's text as written, used unchanged for the final endpoint of an absolute move. */
  readonly written: string;
  /** Model units (mm, or degrees on a rotary axis) per program unit. */
  readonly scale: number;
  /** Physical mm of travel per model unit (see `travelBoundMm`); null when unknown. */
  readonly mmPerUnit: number | null;
  readonly decimals: number;
}

/** One axis's share of a move, for `travelBoundMm`. */
export interface TravelPart {
  readonly axis: Axis;
  /** Delta in model units: mm on X/Y/Z, degrees on A/B/C. */
  readonly delta: number;
  /** Physical mm per model unit, or null when no conversion is known. */
  readonly mmPerUnit: number | null;
}

/**
 * A true upper bound on the physical travel of a straight move, mm, or null
 * when it cannot be bounded (SAFETY §4.3 H1: the overrun distance never
 * under-reports). The linear axes move along a straight line, so they add
 * their Euclidean length; each rotary axis adds its own surface travel
 * `|Δ°| × mmPerUnit`. By the triangle inequality on the velocity, that sum
 * is never below the length of the combined (helical) path. A moving rotary
 * axis with no known conversion makes the bound unknown, never a guess.
 */
export function travelBoundMm(parts: readonly TravelPart[]): number | null {
  const linear: number[] = [];
  let rotary = 0;
  for (const p of parts) {
    if (p.delta === 0) continue;
    if (p.mmPerUnit === null) return null;
    if (ROTARY.has(p.axis)) rotary += Math.abs(p.delta) * p.mmPerUnit;
    else linear.push(p.delta * p.mmPerUnit);
  }
  return Math.hypot(...linear) + rotary;
}

export function* linearSteps(
  axes: readonly LinearAxis[], absolute: boolean, timing: MoveTiming,
): Generator<void, SplitResult> {
  const moving = axes.filter((a) => a.delta !== 0).map((a) => a.axis);
  const { budget, minimum, duration } = splitTiming(timing, moving);
  const totalMm = Math.hypot(...axes.map((a) => a.delta * a.scale));
  let n = Math.max(2, minimum);
  for (; n <= MAX_SEGMENTS; n++) {
    if (totalMm / n < MIN_SEGMENT_MM) break;
    const segments: Segment[] = [];
    let ok = true;
    // Program-unit position after the previous sub-segment, as written.
    let previous = axes.map((a) => (absolute ? a.start : 0));
    for (let k = 1; k <= n; k++) {
      yield;
      const last = k === n;
      const base = (a: LinearAxis): number => (absolute ? a.start : 0);
      const position = axes.map((a) => (last ? base(a) + a.delta : roundTo(base(a) + (a.delta * k) / n, a.decimals)));
      const words = axes.map((a, i) => {
        const here = position[i] as number;
        const before = previous[i] as number;
        if (absolute) return last ? `${a.axis}${a.written}` : `${a.axis}${formatNumber(here, a.decimals)}`;
        const places = last ? Math.max(a.decimals, decimalsIn(a.written)) : a.decimals;
        return `${a.axis}${formatNumber(here - before, places)}`;
      });
      const step = axes.map((a, i) => ((position[i] as number) - (previous[i] as number)) * a.scale);
      const plannerLength = Math.hypot(...step);
      const boundMm = travelBoundMm(axes.map((a, i) => ({ axis: a.axis, delta: step[i] as number, mmPerUnit: a.mmPerUnit })));
      const d = duration(plannerLength);
      /* c8 ignore next -- the caller has already modelled the whole move, so every moving axis has a velocity */
      if (d.kind !== 'ok') return { kind: 'impossible', detail: `no velocity for axis ${d.axis}` };
      if (d.seconds > budget) {
        ok = false;
        break;
      }
      segments.push({ words, plannerLength, boundMm, seconds: d.seconds });
      previous = position;
    }
    if (ok) return { kind: 'ok', segments };
  }
  return { kind: 'impossible', detail: 'the move would need sub-segments shorter than the split tolerance allows' };
}
