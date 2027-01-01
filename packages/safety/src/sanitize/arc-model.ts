/** Plane axes in EN order (axis 0, axis 1, linear) and their offset letters. */
export const PLANES = Object.freeze({
  G17: { a0: 'X', a1: 'Y', lin: 'Z', o0: 'I', o1: 'J' },
  G18: { a0: 'Z', a1: 'X', lin: 'Y', o0: 'K', o1: 'I' },
  G19: { a0: 'Y', a1: 'Z', lin: 'X', o0: 'J', o1: 'K' },
} as const);

export type Plane = keyof typeof PLANES;

/** How the end point of a centre-format arc in G90 lies to its start, by the words alone (wordPlaces.ts). */
export interface WordEnd {
  /** On both axes the board has the same number twice. */
  readonly same: boolean;
  /** How far the board's own difference on one axis may be from the difference of the words (mm). */
  readonly errorMm: number;
}

/** An arc in start-relative millimetres, as the firmware would see it. */
export interface ArcInput {
  readonly clockwise: boolean;
  /** Target relative to the start: plane axis 0, plane axis 1, linear axis (mm). */
  readonly d0: number;
  readonly d1: number;
  readonly dLin: number;
  /** Centre relative to the start (centre format), or null for R format. */
  readonly centre: { readonly c0: number; readonly c1: number } | null;
  /** R (mm, signed) for R format. */
  readonly radius: number | null;
  /** True when neither plane axis is on the line (a centre-format full circle). */
  readonly noPlaneEndpoint: boolean;
  /** P rotations, or null. */
  readonly rotations: number | null;
  /** What the firmware compares to decide a coincident arc (`DialectJobGcode.arcCoincidence`). */
  readonly coincidence: 'position' | 'angle';
  /**
   * The largest absolute machine coordinate, work coordinate or work offset
   * (mm) on the two plane axes at the start. It sizes the float32 rounding
   * band (`positionErrorMm`).
   */
  readonly magnitudeMm: number;
  /**
   * How far the firmware's start-relative end point and centre may be from
   * `d0`/`d1` and the centre because the start itself is only known to this
   * many mm (reported precision plus float32 accumulation; analyze.ts). 0 for an
   * arc whose end point and centre are written relative to the start (G91 and
   * G91.1), where the firmware adds them to its own position.
   */
  readonly startUncertaintyMm: number;
  /** What the words of start and end say of an arc on a board that compares positions (wordPlaces.ts). It then decides. */
  readonly wordEnd?: WordEnd | undefined;
}

export interface ArcModel {
  readonly radius: number;
  /** Centre relative to the start (mm). */
  readonly c0: number;
  readonly c1: number;
  /** EN start angle: atan2 of the start seen from the centre, measured from axis 1 towards axis 0. */
  readonly theta: number;
  /** Signed angular travel (CW positive, as EN). */
  readonly travel: number;
  readonly lengthMm: number;
  /**
   * The largest coordinate magnitude anywhere on the arc (mm): the start
   * magnitude plus the end point and diameter. Sub-arcs are re-checked with
   * the rounding band it gives.
   */
  readonly pathMagnitudeMm: number;
}

export type ArcModelResult =
  | { readonly kind: 'ok'; readonly arc: ArcModel }
  /** The firmware would refuse the arc. */
  | { readonly kind: 'invalid'; readonly detail: string }
  /** The firmware's float32 decision cannot be predicted: it lies within the rounding band. */
  | { readonly kind: 'ambiguous'; readonly detail: string };

/** fp_EQ's EPSILON, `(float)0.00001` (@cite EN util.h:183-188; TG util.h:113-125). */
export const FP_EPSILON = Math.fround(0.00001);

/**
 * Relative bound on the float32 rounding of a coordinate the firmware
 * computes (mm per mm of magnitude). One float32 rounding is at most 2^-24 of
 * the value; a target passes through a handful (the word, the unit
 * conversion, the offset sum, the stored position), so 2^-20 (sixteen
 * roundings) is a deliberate over-estimate.
 */
export const F32_RELATIVE_ERROR = 2 ** -20;

/** Absolute floor of the position error (mm), for coordinates near zero. */
export const F32_ABSOLUTE_ERROR_MM = 1e-9;

/** Absolute angle error (radians) of float32 atan2 and its operands near pi: about eight float32 ulps at pi. */
export const F32_ANGLE_ERROR = 2 ** -19;

/** An R-format arc's chord must be at least this many position errors, so float32 cannot turn its centre. */
export const R_CHORD_ERRORS = 100;

/**
 * Relative bound on the float32 rounding one move adds to the firmware's
 * position (mm per mm of the magnitudes involved). A target is the word
 * (one rounding), its unit conversion (one) and its sum with the position or
 * the offset (one), each at most 2^-24 of the value; 2^-22 is four roundings.
 * The firmware keeps the target as its new position (@cite EN
 * canonical_machine.c:524-546 `cm_set_model_target`, :426-427 `cm_finalize_move`), so
 * over a run of incremental moves these add up.
 */
export const F32_STEP_ERROR = 2 ** -22;

/** Float32 rounding bound (mm) of one firmware sum or difference of these values (mm). */
export function stepErrorMm(...values: readonly number[]): number {
  let sum = 0;
  for (const v of values) sum += Math.abs(v);
  return F32_STEP_ERROR * sum + F32_ABSOLUTE_ERROR_MM;
}

/** Decimals the board reports positions, offsets and stored positions with (config_app.c precision 3). */
export const REPORTED_DECIMALS = 3;

/**
 * How far the true value may be from a reported one (mm, or degrees): half
 * the last printed digit in the unit it was printed in (`unitMm` mm per
 * printed unit: 1, or 25.4 for a value the board converted to inches), plus
 * the float32 printing error of the value's size.
 */
export function reportedErrorMm(valueMm: number, unitMm: number): number {
  return 0.5 * 10 ** -REPORTED_DECIMALS * unitMm + F32_RELATIVE_ERROR * Math.abs(valueMm) + F32_ABSOLUTE_ERROR_MM;
}

/**
 * Bound on the float32 error of the start and end coordinates of an arc
 * (mm), from the start magnitude and the end point's distance from it.
 */
export function positionErrorMm(magnitudeMm: number, d0: number, d1: number): number {
  return F32_RELATIVE_ERROR * (magnitudeMm + Math.abs(d0) + Math.abs(d1)) + F32_ABSOLUTE_ERROR_MM;
}

/** fp_EQ of a firmware difference whose exact value is within `err` of `delta`: equal, not equal, or undecidable. */
function fpEq(delta: number, err: number): 'eq' | 'ne' | 'band' {
  const d = Math.abs(delta);
  if (d + err < FP_EPSILON) return 'eq';
  if (d - err >= FP_EPSILON) return 'ne';
  return 'band';
}

export type TravelResult =
  | { readonly kind: 'ok'; readonly travel: number }
  | { readonly kind: 'invalid'; readonly detail: string }
  | { readonly kind: 'ambiguous'; readonly detail: string };

/** One arc in start-relative mm as the firmware decides its travel: end point and centre in the plane. */
export interface TravelInput {
  readonly coincidence: 'position' | 'angle';
  readonly clockwise: boolean;
  /** True for a centre-format (I/J/K) arc, false for R format (whose centre the caller derived). */
  readonly centreFormat: boolean;
  readonly d0: number;
  readonly d1: number;
  readonly c0: number;
  readonly c1: number;
  readonly radius: number;
  /** Whole turns from P (0 when absent). */
  readonly rotations: number;
  readonly positionErrorMm: number;
  /** How many position errors the end may lie beside its place, as an angle at the centre. Two axes: the root of 2. */
  readonly angleErrors?: number;
}

/**
 * Angular travel of an arc that has a plane end point, as the dialect's
 * float32 code decides it, or why it cannot be predicted.
 *
 * - EN, centre format: both plane end points fp_EQ to the start is a full
 *   circle in the arc's direction (@cite EN plan_arc.c:345-350); otherwise
 *   the atan2 travel, and a travel that is fp_ZERO alarms (@cite EN
 *   plan_arc.c:368-371).
 * - TG: start and end angles fp_EQ (compared as atan2 returns them, not
 *   modulo 2π) is zero travel (@cite TG plan_arc.c:285-286); otherwise the
 *   atan2 travel. P turns are then added by direction (@cite TG
 *   plan_arc.c:298-303).
 * - R format on both: the radius path skips EN's position test (@cite EN
 *   plan_arc.c:346), and end points equal on the plane axes give the radius
 *   code a zero divisor (@cite EN `_compute_arc_offsets_from_radius`), so an
 *   R arc must have clearly separate plane end points.
 */
export function arcTravel(t: TravelInput): TravelResult {
  const err = t.positionErrorMm;
  const ambiguous = (why: string): TravelResult => ({ kind: 'ambiguous', detail: why });
  const e0 = fpEq(t.d0, err);
  const e1 = fpEq(t.d1, err);
  if (!t.centreFormat) {
    if (e0 !== 'ne' && e1 !== 'ne') return ambiguous('its end point is within float32 rounding of its start, which the firmware cannot turn into a radius arc');
    if (Math.hypot(t.d0, t.d1) < R_CHORD_ERRORS * err) return ambiguous('its end points are too close for the firmware to place the R-format centre reliably in float32');
  }
  const position = t.coincidence === 'position' && t.centreFormat;
  const turn = (travel: number): number => travel + (t.clockwise ? 1 : -1) * 2 * Math.PI * t.rotations;
  if (position && e0 === 'eq' && e1 === 'eq') return { kind: 'ok', travel: turn(0) + (t.clockwise ? 2 : -2) * Math.PI };
  if (position && e0 !== 'ne' && e1 !== 'ne') return ambiguous('its end point is within float32 rounding of the firmware\'s coincident-end-point test, which would make it a full circle');
  return angularTravel(t, err, turn, ambiguous);
}

function angularTravel(
  t: TravelInput,
  err: number,
  turn: (travel: number) => number,
  ambiguous: (why: string) => TravelResult,
): TravelResult {
  const thetaStart = Math.atan2(-t.c0, -t.c1);
  const thetaEnd = Math.atan2(t.d0 - t.c0, t.d1 - t.c1);
  let travel = thetaEnd - thetaStart;
  // Distance of the end angle from the start angle, modulo a turn: where the direction corrections switch.
  const gap = Math.abs(travel - 2 * Math.PI * Math.round(travel / (2 * Math.PI)));
  const angleErr = ((t.angleErrors ?? 4) * err) / t.radius + F32_ANGLE_ERROR;
  if (gap < FP_EPSILON + angleErr) {
    const nearCut = Math.PI - Math.abs(thetaStart) < angleErr || Math.PI - Math.abs(thetaEnd) < angleErr;
    if (t.coincidence === 'angle' && t.centreFormat && gap + angleErr < FP_EPSILON && !nearCut) {
      const zero = turn(0);
      return zero === 0
        ? { kind: 'invalid', detail: 'its start and end angles are equal to the firmware, so it has no angular travel' }
        : { kind: 'ok', travel: zero };
    }
    return ambiguous('its end angle is within float32 rounding of its start angle, where the firmware\'s direction test can go either way');
  }
  if (t.clockwise) {
    if (travel <= 0) travel += 2 * Math.PI;
  } else if (travel > 0) {
    travel -= 2 * Math.PI;
  }
  return { kind: 'ok', travel: turn(travel) };
}
