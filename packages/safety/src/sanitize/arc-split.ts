import type { Axis } from './types.ts';
import { arcTravel, positionErrorMm, PLANES, type ArcInput, type ArcModel, type Plane } from './arc-model.ts';
import { MAX_SEGMENTS, MIN_SEGMENT_MM, splitTiming, type MoveTiming, type Segment, type SplitResult } from './split-timing.ts';
import { decimalsIn, formatNumber, roundTo } from './duration.ts';

/** How far a sub-arc's end radius may differ from its start radius after rounding (mm). */
export const ARC_CONTINUITY_MM = 0.001;

/** How far a sub-arc's travel, as the firmware will compute it, may differ from the intended travel (radians). */
export const ARC_TRAVEL_TOLERANCE_RAD = 1e-3;

/** How an arc's sub-segments are written. */
export interface ArcWriting {
  readonly plane: Plane;
  readonly absolute: boolean;
  /** G90.1: I/J/K are the centre in work coordinates, not offsets from the start. */
  readonly absoluteCentre: boolean;
  /**
   * Program values of the start on plane axis 0, axis 1 and the linear axis,
   * or null where unknown. Required (non-null) on the plane axes for an
   * absolute move or G90.1, and on the linear axis for an absolute helix.
   */
  readonly start0: number | null;
  readonly start1: number | null;
  readonly startLin: number | null;
  /** mm per program unit, and decimals. */
  readonly scale: number;
  readonly decimals: number;
  /** Final endpoint words as written (absolute moves), or the program-unit deltas (incremental). */
  readonly written: { readonly a0: string; readonly a1: string; readonly lin: string };
  /** Whether the linear axis is written at all. */
  readonly linearMoves: boolean;
}

function required(v: number | null): number {
  /* c8 ignore next -- the caller blocks an arc whose written start is unknown (finding P0-10#2) */
  if (v === null) throw new Error('splitArc: a start that must be written is unknown');
  return v;
}

export function* arcSteps(
  arc: ArcModel, input: ArcInput, writing: ArcWriting, timing: MoveTiming,
): Generator<void, SplitResult> {
  const p = PLANES[writing.plane];
  const moving: Axis[] = [p.a0, p.a1];
  if (input.dLin !== 0) moving.push(p.lin);
  const s = writing.scale;
  const dec = writing.decimals;
  const { budget, minimum, duration } = splitTiming(timing, moving);
  const lastPlaces = Math.max(dec, decimalsIn(writing.written.a0), decimalsIn(writing.written.a1), decimalsIn(writing.written.lin));
  const centreFrame = writing.absolute || writing.absoluteCentre;
  const start0 = centreFrame ? required(writing.start0) : 0;
  const start1 = centreFrame ? required(writing.start1) : 0;
  // Positions are in the frame the words are written in: absolute program values, or relative to the start.
  const base0 = writing.absolute ? start0 : 0;
  const base1 = writing.absolute ? start1 : 0;
  const baseLin = writing.absolute && writing.linearMoves ? required(writing.startLin) : 0;
  const centre0 = base0 + arc.c0 / s;
  const centre1 = base1 + arc.c1 / s;
  let n = Math.max(2, minimum, Math.ceil(Math.abs(arc.travel) / (Math.PI / 2)));
  for (; n <= MAX_SEGMENTS; n++) {
    const chord = 2 * arc.radius * Math.sin(Math.abs(arc.travel) / n / 2);
    if (chord < MIN_SEGMENT_MM) break;
    const result = yield* attempt(n);
    if (result) return result;
  }
  return { kind: 'impossible', detail: 'the arc would need sub-arcs shorter than the split tolerance allows' };

  function* attempt(n: number): Generator<void, SplitResult | undefined> {
    const segments: Segment[] = [];
    let prev0 = base0;
    let prev1 = base1;
    let prevLin = baseLin;
    for (let k = 1; k <= n; k++) {
      yield;
      const last = k === n;
      const angle = arc.theta + (arc.travel * k) / n;
      const e0 = last ? base0 + input.d0 / s : roundTo(centre0 + (Math.sin(angle) * arc.radius) / s, dec);
      const e1 = last ? base1 + input.d1 / s : roundTo(centre1 + (Math.cos(angle) * arc.radius) / s, dec);
      const eLin = last ? baseLin + input.dLin / s : roundTo(baseLin + (input.dLin * k) / n / s, dec);
      // I/J/K as written: the centre in work coordinates (G90.1), or the offset from this sub-arc's start.
      const o0 = writing.absoluteCentre ? roundTo(start0 + arc.c0 / s, dec) : roundTo(centre0 - prev0, dec);
      const o1 = writing.absoluteCentre ? roundTo(start1 + arc.c1 / s, dec) : roundTo(centre1 - prev1, dec);
      const lengthMm = arcLength(arc, input, n, {
        start: [prev0, prev1, prevLin], end: [e0, e1, eLin], scale: s, last,
        centre: [writing.absoluteCentre ? o0 - start0 + base0 : prev0 + o0,
          writing.absoluteCentre ? o1 - start1 + base1 : prev1 + o1],
      });
      if (lengthMm === null) return { kind: 'impossible', detail: 'a sub-arc fails the continuity check after rounding' };
      // Arcs carry no rotary words (blocked by the caller), so the planner length is mm.
      const d = duration(lengthMm);
      /* c8 ignore next -- the caller has already modelled the whole arc, so every moving axis has a velocity */
      if (d.kind !== 'ok') return { kind: 'impossible', detail: `no velocity for axis ${d.axis}` };
      if (d.seconds > budget) return undefined;
      segments.push({ words: segmentWords(), plannerLength: lengthMm, boundMm: lengthMm, seconds: d.seconds });
      prev0 = e0;
      prev1 = e1;
      prevLin = eLin;

      function segmentWords(): string[] {
        const words: string[] = [];
        if (writing.absolute) {
          words.push(last ? `${p.a0}${writing.written.a0}` : `${p.a0}${formatNumber(e0, dec)}`);
          words.push(last ? `${p.a1}${writing.written.a1}` : `${p.a1}${formatNumber(e1, dec)}`);
          if (writing.linearMoves) words.push(last ? `${p.lin}${writing.written.lin}` : `${p.lin}${formatNumber(eLin, dec)}`);
        } else {
          const places = last ? lastPlaces : dec;
          words.push(`${p.a0}${formatNumber(e0 - prev0, places)}`);
          words.push(`${p.a1}${formatNumber(e1 - prev1, places)}`);
          if (writing.linearMoves) words.push(`${p.lin}${formatNumber(eLin - prevLin, places)}`);
        }
        words.push(`${p.o0}${formatNumber(o0, dec)}`, `${p.o1}${formatNumber(o1, dec)}`);
        return words;
      }
    }
    return { kind: 'ok', segments };
  }
}

/** Endpoints and centre after rounding, all in the same written coordinate frame. */
interface SubArc {
  start: [number, number, number];
  end: [number, number, number];
  centre: [number, number];
  scale: number;
  last: boolean;
}

function radiusMm(segment: SubArc, at: 'start' | 'end'): number {
  const [x, y] = segment[at];
  const [cx, cy] = segment.centre;
  return Math.hypot(x - cx, y - cy) * segment.scale;
}

function arcLength(arc: ArcModel, input: ArcInput, n: number, segment: SubArc): number | null {
  const { start: [prev0, prev1, prevLin], end: [e0, e1, eLin], centre: [k0, k1], scale: s, last } = segment;
  const rStart = radiusMm(segment, 'start');
  const rEnd = radiusMm(segment, 'end');
  const intendedErr = last ? Math.abs(Math.hypot(input.d0 - arc.c0, input.d1 - arc.c1) - arc.radius) : 0;
  // The travel the firmware will compute for this sub-arc from the numbers written, with its float32 rules.
  const firmware = arcTravel({
    coincidence: input.coincidence,
    clockwise: input.clockwise,
    centreFormat: true,
    d0: (e0 - prev0) * s,
    d1: (e1 - prev1) * s,
    c0: (k0 - prev0) * s,
    c1: (k1 - prev1) * s,
    radius: rStart,
    rotations: 0,
    // The start's uncertainty stays in every sub-arc's band: the first starts where the board really is,
    // and incremental sub-arcs carry that start along.
    positionErrorMm: positionErrorMm(arc.pathMagnitudeMm, 0, 0) + input.startUncertaintyMm,
  });
  const travel = firmware.kind === 'ok' ? firmware.travel : NaN;
  const chordWritten = Math.hypot(e0 - prev0, e1 - prev1) * s;
  if (
    !(Math.abs(travel - arc.travel / n) <= ARC_TRAVEL_TOLERANCE_RAD) ||
    Math.abs(rEnd - rStart) > ARC_CONTINUITY_MM + intendedErr ||
    chordWritten < MIN_SEGMENT_MM
  ) {
    return null;
  }
  return Math.hypot(travel * rStart, (eLin - prevLin) * s);
}
