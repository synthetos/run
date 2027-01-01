/**
 * Move modelling and long-move splitting (SAFETY §4.3 "Ceiling", §4.7 step
 * 6a, T-S64).
 *
 * A feed move's modelled duration is its path length over
 * `v_eff = min(F, fr) × k`; a rapid's is over `vm × k`. TinyG limits feed
 * moves by the axis feed rate maximum `fr` and only rapids by the velocity
 * maximum `vm` (@cite EN plan_line.c:432-436 `_calc_move_times`; TG the
 * same). `fr` and `vm` are the smallest board value among the axes that
 * move, so the model never assumes a move faster than its slowest axis
 * allows (the firmware takes the longest per-axis time, which is never
 * above length / min(fr)); a smaller `v_eff` gives a longer modelled time and
 * shorter sub-segments, so every simplification here errs towards more
 * splitting.
 *
 * Arcs follow the firmware arc code where it decides geometry: the centre
 * from I/J/K or R (@cite EN plan_arc.c:475-514), the angular travel with
 * rotations and full circles (@cite EN plan_arc.c:321-366), and the plane
 * axis order, including G18 as (Z, X) (@cite EN plan_arc.c:176-190).
 *
 * The firmware decides an arc's travel in float32 with fp_EQ (`fabs(a-b) <
 * (float)0.00001`, @cite EN util.h:183-188; TG util.h:113-125), and the two
 * dialects test different things (`DialectJobGcode.arcCoincidence`): EN
 * compares the end POSITION with the start on both plane axes and runs a full
 * circle when they are equal (@cite EN plan_arc.c:341-362); TG compares the
 * end ANGLE with the start angle and treats equal angles as zero travel plus
 * P turns (@cite TG plan_arc.c:276-303). Double precision cannot reproduce
 * either test near its boundary, so every such decision is made with an error
 * band that bounds the float32 rounding from the machine coordinates' size:
 * clearly inside or clearly outside is modelled, anything in the band is
 * refused as ambiguous (finding P0-10#1).
 *
 * The band also carries how well the sanitiser knows the start. The board
 * reports its machine position, offsets and stored positions to three
 * decimals (@cite EN config_app.c:166-178 `mpo` precision 3, :388-450 `g54x`..
 * `g30c` precision 3; TG config_app.c:131-143, :392-454), so a reported 0.000
 * may be 0.0004 mm, fifty times fp_EQ's EPSILON; and every incremental move
 * adds float32 rounding the double-precision model does not see. That
 * per-axis uncertainty (analyze.ts tracks it; `startUncertaintyMm` here) widens
 * every coincidence and branch-cut decision, so an arc whose end could be the
 * start on the real board is refused as ambiguous, never given the short path.
 */
import type { MotionModel } from './types.ts';
import { complete } from './stages.ts';
import { linearSteps, type LinearAxis } from './linear-split.ts';
import { arcTravel, positionErrorMm, type ArcInput, type ArcModelResult, type ArcModel, type TravelResult } from './arc-model.ts';
import { arcSteps, type ArcWriting } from './arc-split.ts';
import type { SplitResult } from './split-timing.ts';
import { formatNumber } from './duration.ts';

export { type Segment, type SplitResult, SPLIT_BUDGET, MAX_SEGMENTS, MIN_SEGMENT_MM } from './split-timing.ts';
export { formatNumber, moveSeconds, roundTo, noVelocityMessage, type DurationResult } from './duration.ts';

/** Endpoint rounding (SAFETY §4.7 step 6a): 0.0001 mm, 0.00001 in, and 0.0001° for rotary axes. */
export const DECIMALS = Object.freeze({ mm: 4, in: 5, rotary: 4 });

export * from './linear-split.ts';

/**
 * Splits a straight move into the fewest sub-segments whose modelled
 * duration, recomputed from the rounded endpoints actually written, stays
 * within the ceiling. Straight moves are divided exactly; an incremental
 * move's sub-deltas are differences of rounded cumulative positions, so they
 * add up to the original delta (SAFETY §4.7 step 6a).
 */
export function splitLinear(
  axes: readonly LinearAxis[],
  absolute: boolean,
  feedMmPerMin: number | null,
  totalSeconds: number,
  motion: MotionModel,
): SplitResult {
  return complete(linearSteps(axes, absolute, { feedMmPerMin, totalSeconds, motion }));
}

export * from './arc-model.ts';

/** Smallest R the firmware accepts (MIN_ARC_RADIUS, @cite EN plan_arc.h). */
const MIN_ARC_RADIUS_MM = 0.1;

/**
 * The arc the firmware would run, or why it would refuse it. A centre whose
 * start and end radii differ by more than max(0.005 mm, 0.1 % of the radius)
 * is refused here: EN alarms above its own tolerance and TG's test is
 * inverted (@cite TG plan_arc.c:262-264), so the strictest common rule is used.
 */
export function modelArc(input: ArcInput): ArcModelResult {
  let c0: number;
  let c1: number;
  let radius: number;
  if (input.centre === null) {
    const r = input.radius as number;
    if (Math.abs(r) < MIN_ARC_RADIUS_MM) return { kind: 'invalid', detail: 'the arc radius is below the firmware minimum' };
    const x = input.d0;
    const y = input.d1;
    const chord = Math.hypot(x, y);
    if (chord === 0) return { kind: 'invalid', detail: 'an R-format arc needs an end point different from its start' };
    const disc = 4 * r * r - chord * chord;
    if (disc < -1e-6) return { kind: 'invalid', detail: 'the arc radius is smaller than half the distance between its end points' };
    let h = disc > 0 ? -Math.sqrt(disc) / chord : 0;
    if (!input.clockwise) h = -h;
    if (r < 0) h = -h;
    c0 = (x - y * h) / 2;
    c1 = (y + x * h) / 2;
    radius = Math.abs(r);
  } else {
    c0 = input.centre.c0;
    c1 = input.centre.c1;
    if (c0 === 0 && c1 === 0) return { kind: 'invalid', detail: 'the arc offsets are missing or zero' };
    radius = Math.hypot(c0, c1);
  }
  const end0 = input.d0 - c0;
  const end1 = input.d1 - c1;
  const err = Math.abs(Math.hypot(end0, end1) - radius);
  if (err > Math.max(0.005, radius * 0.001)) {
    return { kind: 'invalid', detail: `the arc end point is ${formatNumber(err, 4)} mm off the circle through its start` };
  }
  const theta = Math.atan2(-c0, -c1);
  const t = travelOf(input, { c0, c1, radius });
  if (t.kind !== 'ok') return t;
  const { travel } = t;
  if (travel === 0) return { kind: 'invalid', detail: 'the arc has no movement' };
  const lengthMm = Math.hypot(travel * radius, Math.abs(input.dLin));
  const pathMagnitudeMm = input.magnitudeMm + Math.abs(input.d0) + Math.abs(input.d1) + 2 * radius;
  return { kind: 'ok', arc: { radius, c0, c1, theta, travel, lengthMm, pathMagnitudeMm } };
}

function travelOf(input: ArcInput, centre: { readonly c0: number; readonly c1: number; readonly radius: number }): TravelResult {
  const { clockwise, wordEnd, d0, d1 } = input;
  const turn = (clockwise ? 2 : -2) * Math.PI;
  if (wordEnd?.same) return { kind: 'ok', travel: turn };
  // No plane end point: P turns, one by default (@cite EN plan_arc.c:218-230, :361-365; TG plan_arc.c:276-280).
  if (input.centre !== null && input.noPlaneEndpoint) return { kind: 'ok', travel: turn * (input.rotations ?? 1) };
  return arcTravel({
    ...centre, clockwise, d0, d1,
    coincidence: input.coincidence,
    centreFormat: input.centre !== null,
    rotations: input.rotations ?? 0,
    ...(wordEnd === undefined
      ? { positionErrorMm: positionErrorMm(input.magnitudeMm, d0, d1) + input.startUncertaintyMm }
      : { positionErrorMm: wordEnd.errorMm, angleErrors: Math.SQRT2 }),
  });
}

export * from './arc-split.ts';

/**
 * Splits an arc into sub-arcs of at most a quarter turn each, with
 * recomputed I/J/K (an R-format arc is re-expressed as I/J/K), endpoints
 * rounded to the step in `DECIMALS`, and continuity re-checked: each
 * sub-arc's start and end radius must agree, and the travel the firmware
 * will compute from the written numbers, with the dialect's float32
 * coincidence rule (`arcTravel`), must equal the intended travel
 * (SAFETY §4.7 step 6a).
 *
 * The start is read only where it is written: on both plane axes of an
 * absolute move (and the linear axis when it moves), and for G90.1 centres.
 * The caller has refused the arc when such a start is unknown; it is never
 * assumed (finding P0-10#2).
 */
export function splitArc(
  arc: ArcModel,
  input: ArcInput,
  writing: ArcWriting,
  feedMmPerMin: number,
  totalSeconds: number,
  motion: MotionModel,
): SplitResult {
  return complete(arcSteps(arc, input, writing, { feedMmPerMin, totalSeconds, motion }));
}
