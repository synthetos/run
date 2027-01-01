/**
 * Independent review P0-10 #1 and #2 (batch 13; still open at the 89e2b5f fix
 * verification): arc coincidence decided with each dialect's own float32
 * rule, and absolute arc endpoints never invented.
 *
 * Source, read with `git show` only:
 * - EN a7489b79 plan_arc.c:341-371: a centre-format arc whose end point is
 *   fp_EQ to the start on BOTH plane axes (machine coordinates, float32) is a
 *   full circle in its direction; otherwise the atan2 travel decides, and a
 *   travel that is fp_ZERO alarms 159. util.h:183-188: fp_EQ(a,b) is
 *   fabs(a-b) < (float)0.00001.
 * - TG d041839 plan_arc.c:276-303: equal ANGLES (fp_EQ) are zero angular
 *   travel, plus P turns by direction; :165-167 refuses a zero-length arc.
 * - Both: radius arcs with fp_EQ X, Y and Z end points are refused; a radius
 *   arc whose plane end points coincide divides by zero (plan_arc.c, the
 *   `_compute_arc_offsets_from_radius` hypotf(x, y) divisor).
 *
 * The firmware-model cross-check (the same lines run on the corrected
 * test-kit models) is packages/safety/test/arc-models.test.ts.
 */
import { TINYG_440, TINYG_EN } from '@synthetos/protocol';
import { describe, expect, it } from 'vitest';
import type { StartState } from '../src/index.ts';
import { overrunBound } from '../src/overrun.ts';
import { arcTravel } from '../src/sanitize/arc-model.ts';
import { lexLine } from '../src/sanitize/lex.ts';
import { blocks, bodies, run, START } from './sanitizeHelpers.ts';

const EN = TINYG_EN;
const TG = TINYG_440;
const CIRCLE_R10 = 2 * Math.PI * 10;

/** START with some fields left out (unknown). */
function without(...keys: (keyof StartState)[]): StartState {
  const s: Record<string, unknown> = { ...START };
  for (const k of keys) delete s[k];
  return s as StartState;
}

function at(x: number, y: number, z = 0): StartState {
  return { ...START, machine: { X: x, Y: y, Z: z, A: 0, B: 0, C: 0 } };
}

function words(body: string): Map<string, number> {
  const lexed = lexLine(body);
  if (lexed.kind !== 'ok') throw new Error(body);
  return new Map(lexed.words.filter((w) => w.letter !== 'G' && w.letter !== 'M').map((w) => [w.letter, w.value]));
}

/**
 * The board reports its position to three decimals, so the sanitiser knows
 * the start only after the job has commanded it. These cases position the
 * plane axes first (`G0 X0 Y0`, an absolute move whose end the firmware stores
 * as written); without that line the same arcs are refused as ambiguous (see
 * "arc uncertainty" below).
 */
const POSITIONED = 'G0 X0 Y0\n';


describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {

  it('EN: G3/G2 X0.000001 Y0 I0 J10 is a full circle (P0-10#1 reproduction), split, with a true bound', () => {
    for (const code of ['G3', 'G2']) {
      const r = run(`${POSITIONED}${code} X0.000001 Y0 I0 J10 F100\n`, EN);
      expect(r.report.blocked, code).toBe(false);
      expect(r.report.splits).toHaveLength(1);
      const bound = overrunBound(r.lines).mmUpperBound;
      expect(bound).toBeGreaterThan(CIRCLE_R10 - 0.01);
      expect(bound).toBeLessThan(CIRCLE_R10 + 0.01);
      // Half way round, the circle about (0, 10) passes (0, 20).
      expect(r.lines.some((l) => Math.abs((words(l.body).get('Y') ?? 0) - 20) < 0.01)).toBe(true);
      expect(r.lines.at(-1)?.body).toMatch(new RegExp(`^${code} X0.000001 Y0 I`));
    }
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('EN: away from the branch cut a 0.000001 mm end point is still a full circle', () => {
    const r = run(`${POSITIONED}G2 X0 Y-0.000001 I-10 J0 F100\n`, EN);
    expect(r.report.blocked).toBe(false);
    expect(overrunBound(r.lines).mmUpperBound).toBeGreaterThan(CIRCLE_R10 - 0.01);
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('EN: P turns are added to the coincident full circle, one more than written: refused (#330)', () => {
    const r = run(`${POSITIONED}G2 X0 Y-0.000001 I-10 J0 P1 F100\n`, EN);
    expect(blocks(r)).toEqual(['arc-turns']);
    const arc = arcTravel({ coincidence: 'position', clockwise: true, centreFormat: true, d0: 0, d1: -0.000001, c0: -10, c1: 0, radius: 10, rotations: 1, positionErrorMm: 1e-9 });
    expect(arc).toEqual({ kind: 'ok', travel: 4 * Math.PI });
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('EN: a coincident-in-float32 end point at X1000 cannot be decided from double precision: blocked', () => {
    // f32(1000.00003) === 1000, so the firmware runs a full circle; double sees 0.00003 mm (> EPSILON).
    const r = run('G3 X1000.00003 Y0 I0 J10 F100\n', EN, { start: at(1000, 0) });
    expect(r.report.blocked).toBe(true);
    expect(blocks(r)).toContain('arc-ambiguous');
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('EN: just outside fp_EQ the travel is ~1.1e-6 rad, which the firmware alarms on: blocked', () => {
    const r = run('G3 X0.000011 Y0 I0 J10 F100\n', EN);
    expect(blocks(r)).toContain('arc-ambiguous');
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('EN: a 0.0002 mm end point with real angular travel stays a tiny arc (contrast)', () => {
    const r = run(`${POSITIONED}G3 X0.0002 Y0 I0 J10 F100\n`, EN);
    expect(r.report.blocked).toBe(false);
    expect(overrunBound(r.lines).mmUpperBound).toBeLessThan(0.001);
    expect(bodies(r)).toEqual(['G0 X0 Y0', 'G3 X0.0002 Y0 I0 J10 F100']);
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('TG: equal angles are zero travel: a 0.000001 mm end point is refused, not run as an arc', () => {
    for (const code of ['G2', 'G3']) {
      const r = run(`${code} X0 Y-0.000001 I-10 J0 F100\n`, TG);
      expect(r.report.blocked, code).toBe(true);
      expect(r.lines.filter((l) => l.motion !== null && l.motion.plannerLength > 0)).toHaveLength(0);
      // With the start commanded, the firmware's zero-travel refusal is predicted as such.
      const positioned = run(`${POSITIONED}${code} X0 Y-0.000001 I-10 J0 F100\n`, TG);
      expect(blocks(positioned), code).toEqual(['malformed']);
      expect(positioned.report.entries[0]?.message, code).toContain('no angular travel');
    }
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('TG: equal angles with P1 travel exactly one turn (EN runs two: full circle plus P1)', () => {
    const tg = run(`${POSITIONED}G2 X0 Y-0.000001 I-10 J0 P1 F100\n`, TG);
    expect(tg.report.blocked).toBe(false);
    const b = overrunBound(tg.lines).mmUpperBound;
    expect(b).toBeGreaterThan(CIRCLE_R10 - 0.01);
    expect(b).toBeLessThan(CIRCLE_R10 + 0.01);
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('TG: at the atan2 branch cut (I0 J10) a near-coincident end point is blocked as ambiguous', () => {
    for (const body of ['G3 X0.000001 Y0 I0 J10 F100', 'G2 X0 Y0 I0 J10 F100', 'G3 X0 Y0 I0 J10 F100']) {
      expect(blocks(run(`${body}\n`, TG)), body).toContain('arc-ambiguous');
    }
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('R format: end points that coincide in the plane (in float32) are blocked on both dialects', () => {
    for (const d of [EN, TG]) {
      expect(run('G2 X0.000001 Y0 Z1 R10 F100\n', d).report.blocked).toBe(true);
      expect(run('G2 X1000.00003 Y0 R10 F100\n', d, { start: at(1000, 0) }).report.blocked).toBe(true);
    }
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('R format: a chord too short to place the centre in float32 is blocked; a clear chord is not', () => {
    for (const d of [EN, TG]) {
      // At X1000 the position error band is ~0.001 mm, so a 0.05 mm chord could turn the centre.
      expect(blocks(run('G2 X1000.05 Y0 R10 F100\n', d, { start: at(1000, 0) }))).toEqual(['arc-ambiguous']);
      expect(run('G2 X1001 Y0 R10 F100\n', d, { start: at(1000, 0) }).report.blocked).toBe(false);
    }
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('sub-arcs are re-checked with the same rule: a large-radius arc whose pieces fall in the angle band cannot be split', () => {
    // r = 2000, 0.05 mm of travel (2.5e-5 rad) is clear of the band; three pieces of 8.3e-6 rad are not.
    expect(run('G3 X0.05 Y0.000000625 I0 J2000 F100\n', EN).report.blocked).toBe(false);
    expect(blocks(run('G3 X0.05 Y0.000000625 I0 J2000 F0.5\n', EN))).toEqual(['split-impossible']);
  });
});

describe('P0-10 #1: centre-format coincidence follows the dialect fp_EQ rule', () => {


  it('the machine position is needed to bound float32 rounding of an arc', () => {
    const r = run('G91 G2 X0.000001 Y0 I0 J10 F100\n', EN, { start: without('machine') });
    expect(r.report.blocked).toBe(true);
  });
});

describe('P0-10 #2: full circles and split arcs never invent absolute coordinates', () => {
  it('Independent review repro: G2 I10 with the machine position unknown is blocked, not split around (0, 0)', () => {
    const r = run('G2 I10 F100\n', EN, { start: without('machine') });
    expect(r.report.blocked).toBe(true);
    expect(blocks(r)).toContain('unknown-state');
    expect(r.lines.filter((l) => l.motion !== null)).toHaveLength(0);
  });

  it('an absolute full circle needs the start of BOTH plane axes, unsplit too', () => {
    for (const [machine, body] of [
      [{ X: 0, Z: 0 }, 'G2 I10 F100'],
      [{ Y: 0, Z: 0 }, 'G2 I10 F100'],
      [{ X: 0, Z: 0 }, 'G2 I10 F100000'],
      [{ X: 0, Y: 0 }, 'G2 I10 Z-1 F100'],
    ] as const) {
      const r = run(`${body}\n`, EN, { start: { ...START, machine } });
      expect(r.report.blocked, `${JSON.stringify(machine)} ${body}`).toBe(true);
    }
    // Machine position known, but the G54 Y offset (so the work start of Y) unknown: still blocked, even unsplit.
    for (const d of [EN, TG]) {
      const start = { ...START, wcsOffsets: { ...START.wcsOffsets, G54: { X: 0, Z: 0, A: 0, B: 0, C: 0 } } };
      const r = run('G2 I10 F100000\n', d, { start });
      expect(blocks(r)).toEqual(['unknown-state']);
      expect(r.report.entries[0]?.message).toContain('absolute full circle');
      // Incremental, the same circle needs no absolute start.
      expect(run('G91 G2 I10 F100000\n', d, { start }).report.blocked).toBe(false);
    }
  });

  it('a split absolute arc with one plane word needs the start of the omitted axis', () => {
    const r = run('G2 X20 I10 F100\n', EN, { start: { ...START, machine: { X: 0, Z: 0 } } });
    expect(r.report.blocked).toBe(true);
    expect(blocks(r)).toContain('unknown-state');
    // Machine Y known but the G54 Y offset not: the work start of Y is unknown, and the split would have to write it.
    const g54 = { X: 0, Z: 0, A: 0, B: 0, C: 0 };
    const offsetUnknown = run('G2 X20 I10 F100\n', EN, { start: { ...START, wcsOffsets: { ...START.wcsOffsets, G54: g54 } } });
    expect(blocks(offsetUnknown)).toEqual(['unknown-state']);
    expect(offsetUnknown.report.entries[0]?.message).toContain('start position of Y is not known');
    // Unsplit, the same line is sent as written: no Y coordinate is synthesised.
    const fast = run('G2 X20 I10 F100000\n', EN, { start: { ...START, wcsOffsets: { ...START.wcsOffsets, G54: g54 } } });
    expect(bodies(fast)).toEqual(['G2 X20 I10 F100000']);
  });

  it('incremental full circles need no absolute start: sub-deltas add up to zero', () => {
    const start = { ...without('wcs', 'wcsOffsets'), machine: { X: 0, Y: 0, Z: 0 } };
    const r = run('G91 G2 I10 F100\n', EN, { start });
    expect(r.report.blocked).toBe(false);
    const split = r.lines.filter((l) => l.origin === 'split');
    expect(split.length).toBeGreaterThan(1);
    const sum = (k: string): number => split.reduce((s, l) => s + (words(l.body).get(k) ?? 0), 0);
    expect(sum('X')).toBeCloseTo(0, 9);
    expect(sum('Y')).toBeCloseTo(0, 9);
  });

  it('with work offsets, a helical full circle is written about the real work start (10, 0)', () => {
    // G54 = (5, 7, 1); machine (15, 7, 1) is work (10, 0, 0). The circle centre is work (20, 0).
    const off = { X: 5, Y: 7, Z: 1, A: 0, B: 0, C: 0 };
    const start: StartState = { ...START, machine: { X: 15, Y: 7, Z: 1, A: 0, B: 0, C: 0 }, wcsOffsets: { ...START.wcsOffsets, G54: off } };
    const r = run('G2 I10 Z-2 F100\n', EN, { start });
    expect(r.report.blocked).toBe(false);
    const split = r.lines.filter((l) => l.origin === 'split');
    expect(split.length).toBeGreaterThan(3);
    for (const l of split) {
      const w = words(l.body);
      expect(Math.hypot((w.get('X') as number) - 20, w.get('Y') as number), l.body).toBeCloseTo(10, 3);
    }
    expect(split.at(-1)?.body).toMatch(/^G2 X10 Y0 Z-2 I/);
    expect(overrunBound(r.lines).mmUpperBound).toBeCloseTo(Math.hypot(CIRCLE_R10, 2), 3);
  });
});

/**
 * Arc uncertainty (found by the verification of the P0-10#1 fix): the board
 * reports its machine position, offsets and stored positions to three
 * decimals (EN a7489b79 config_app.c:166-178 `mpo` precision 3, :388-450
 * `g54x`..`g30c` precision 3; TG d041839 config_app.c:131-143, :392-454), so
 * a start that reads 0.000 may really be 0.0004 mm away, fifty times fp_EQ's
 * EPSILON, and incremental moves add float32 rounding. Every coincidence and
 * branch-cut decision is widened by that uncertainty; inside the widened band
 * the arc is refused, never given the short path. The firmware-model
 * cross-check of these cases is in arc-models.test.ts.
 */

const PARKED_ARCS = ['G3 X0.0004 Y0 I0 J10 F600', 'G2 X0 Y0.0004 I10 J0 F600'];
describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('reproduction: parked at 0.0004 (reported 0), the arc whose end is the true start is refused on both dialects', () => {
    for (const d of [EN, TG]) {
      for (const body of PARKED_ARCS) {
        const r = run(`${body}\n`, d);
        expect(blocks(r), `${d.id} ${body}`).toEqual(['arc-ambiguous']);
        expect(r.lines.filter((l) => l.motion !== null), `${d.id} ${body}`).toHaveLength(0);
      }
    }
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('once the job commands the plane start, the same arcs are decided again (tiny arcs on EN)', () => {
    for (const body of PARKED_ARCS) {
      const r = run(`G0 X0 Y0\n${body}\n`, EN);
      expect(r.report.blocked, body).toBe(false);
      expect(overrunBound(r.lines).mmUpperBound, body).toBeLessThan(0.001);
    }
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('only the named axis is positioned, and an omitted arc axis ends exactly where it was', () => {
    // G0 X0 leaves Y reported: an arc ending near the Y start is still refused.
    expect(blocks(run('G0 X0\nG2 Y0.0004 I10 J0 F600\n', EN))).toEqual(['arc-ambiguous']);
    // G0 Y0 positions Y; X is omitted from the arc, so the firmware keeps its own X: decided.
    expect(run('G0 Y0\nG2 Y0.0004 I10 J0 F600\n', EN).report.blocked).toBe(false);
    // Writing X0 on the arc measures it from the reported X again: refused.
    expect(blocks(run('G0 Y0\nG2 X0 Y0.0004 I10 J0 F600\n', EN))).toEqual(['arc-ambiguous']);
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('incremental arcs are added to the firmware position and need no absolute start: G91 G3 X0.000001 is a full circle', () => {
    const r = run('G91 G3 X0.000001 Y0 I0 J10 F100\n', EN);
    expect(r.report.blocked).toBe(false);
    expect(overrunBound(r.lines).mmUpperBound).toBeGreaterThan(CIRCLE_R10 - 0.01);
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('a G90.1 centre is measured from the uncertain start: refused even when the end point is incremental', () => {
    expect(blocks(run('G90.1 G91 G3 X0.000001 Y0 I0 J10 F100\n', EN))).toEqual(['arc-ambiguous']);
    expect(run('G0 X0 Y0\nG90.1 G91 G3 X0.000001 Y0 I0 J10 F100\n', EN).report.blocked).toBe(false);
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('R format: the chord must clear the start uncertainty too', () => {
    for (const d of [EN, TG]) {
      // 100 position errors of a reported start (~0.0005 mm) is ~0.05 mm.
      expect(blocks(run('G2 X0.03 Y0 R10 F100\n', d)), d.id).toEqual(['arc-ambiguous']);
      expect(run('G0 X0 Y0\nG2 X0.03 Y0 R10 F100\n', d).report.blocked, d.id).toBe(false);
    }
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('work offsets are reported to three decimals too: a G54 or G55 offset of 0.000 may be 0.0004', () => {
    for (const d of [EN, TG]) {
      // The machine position and the offset are both reported; each widens the band.
      expect(blocks(run('G3 X0.0004 Y0 I0 J10 F600\n', d)), d.id).toEqual(['arc-ambiguous']);
      expect(blocks(run('G55\nG3 X0.0004 Y0 I0 J10 F600\n', d)), d.id).toEqual(['arc-ambiguous']);
      // After switching systems the position is re-derived from the machine position and the new offset.
      expect(blocks(run('G0 X0 Y0\nG55\nG3 X0.0004 Y0 I0 J10 F600\n', d)), d.id).toEqual(['arc-ambiguous']);
      expect(run('G55\nG0 X0 Y0\nG3 X0.0004 Y0 I0 J10 F600\n', d).report.blocked, d.id).toBe(false);
    }
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('an inch board prints offsets in inches: three decimals are 0.0127 mm apart', () => {
    const inch: StartState = { ...START, units: 'G20' };
    // 0.0004 in = 0.01016 mm: clear of a mm board's band, inside an inch board's.
    expect(run('G21\nG3 X0.01016 Y0 I0 J10 F600\n', EN).report.blocked).toBe(false);
    expect(blocks(run('G3 X0.0004 Y0 I0 J0.3937 F20\n', EN, { start: inch }))).toEqual(['arc-ambiguous']);
    // Unknown units at the time of the report are taken as inches.
    expect(blocks(run('G21\nG3 X0.01016 Y0 I0 J10 F600\n', EN, { start: without('units') }))).toEqual(['arc-ambiguous']);
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('G92 and G10 L20 make the work position read the written value: the next arc is decided again', () => {
    for (const d of [EN, TG]) {
      const g92 = run('G92 X0 Y0\nG3 X0.000001 Y0 I0 J10 F100\n', d);
      expect(blocks(g92), d.id).toEqual(d === EN ? [] : ['arc-ambiguous']);
    }
    expect(run('G10 L20 P1 X0 Y0\nG3 X0.000001 Y0 I0 J10 F100\n', EN).report.blocked).toBe(false);
    // G10 L2 writes the offset itself; the machine position is still only reported.
    expect(blocks(run('G10 L2 P1 X0 Y0\nG3 X0.0004 Y0 I0 J10 F600\n', EN))).toEqual(['arc-ambiguous']);
    // After G92.1 the work position is the reported machine position again.
    expect(blocks(run('G92 X0 Y0\nG92.1\nG3 X0.0004 Y0 I0 J10 F600\n', EN))).toEqual(['arc-ambiguous']);
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('G28 and G30 end at a stored position that is only known to its printed precision', () => {
    for (const code of ['G28', 'G30']) {
      expect(blocks(run(`G0 X0 Y0\n${code}\nG3 X0.0004 Y0 I0 J10 F600\n`, EN)), code).toEqual(['arc-ambiguous']);
      expect(run(`${code}\nG0 X0 Y0\nG3 X0.0004 Y0 I0 J10 F600\n`, EN).report.blocked, code).toBe(false);
    }
    // G28.1 stores the firmware's own position. The model does not track that this stored value and the G54
    // offset it was reached through are correlated, so it stays conservative and still refuses.
    expect(run('G0 X0 Y0\nG28.1\nG28\nG3 X0.0004 Y0 I0 J10 F600\n', EN).report.blocked).toBe(true);
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('float32 accumulation over G91 moves widens the band of a following G90 arc', () => {
    const chain = ['G0 X0 Y0', 'G91', ...Array.from({ length: 200 }, () => 'G0 Y0.03'), 'G90'].join('\n');
    // On the board this chain ends at Y6.0000104904 (float32), 0.0000105 from the double-precision sum.
    expect(blocks(run(`${chain}\nG3 X0 Y6.000001 I-1 J0 F600\n`, EN))).toEqual(['arc-ambiguous']);
    expect(run(`${chain}\nG0 X0 Y6\nG3 X0 Y6.000001 I-1 J0 F600\n`, EN).report.blocked).toBe(false);
    // A single incremental move is far inside the band.
    expect(run('G0 X0 Y0\nG91 G0 Y0.03\nG90 G3 X0 Y0.0302 I-1 J0 F600\n', EN).report.blocked).toBe(false);
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  // Verification of c2799da: a split line is what the firmware sums, not the line the job wrote.
  it('a split G91 move is many firmware sums: its float32 drift widens the band of a following G90 arc', () => {
    const prefix = ['G0 X0 Y600', 'G91', 'G1 Y30 F1', 'G90'];
    const split = run(`${prefix.join('\n')}\n`, EN);
    expect(split.report.blocked).toBe(false);
    const segments = split.lines.filter((l) => l.sourceLine === 3);
    expect(segments.length).toBeGreaterThan(700);
    // The firmware's target is its float32 position plus the float32 word, stored as the next position
    // (@cite EN canonical_machine.c:524-546 `cm_set_model_target`, :426-427 `cm_finalize_move`).
    let y = Math.fround(600);
    for (const l of segments) y = Math.fround(y + Math.fround(words(l.body).get('Y') as number));
    expect(Math.abs(y - 630)).toBeGreaterThan(0.005);
    for (const d of [EN, TG]) {
      // The end point is the board's start: a full circle on EN (62.8 mm), not a short arc of the drift.
      const code = y > 630 ? 'G2' : 'G3';
      expect(blocks(run(`${[...prefix, `${code} X0 Y${y} I10 J0 F600`].join('\n')}\n`, d)), d.id).toEqual(['arc-ambiguous']);
      // Commanding the start again makes the arc decidable.
      expect(run(`${[...prefix, 'G0 Y630', `${code} X0 Y630.02 I10 J0 F600`].join('\n')}\n`, d).report.blocked, d.id).toBe(false);
    }
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('a split G91 arc is many firmware sums too: its drift widens the band of a following G90 arc', () => {
    // 1453 sub-arcs of a nearly straight incremental arc; the test-kit EN model (float32 targets) ends at
    // X1530.06787109375, 0.068 mm from the double-precision sum. Before the fix G3 to it was a 0.068 mm arc.
    const prefix = ['G0 X1500 Y0', 'G91 G2 X30 Y0 I15 J-200 F0.5', 'G90'];
    for (const d of [EN, TG]) {
      expect(blocks(run(`${[...prefix, 'G3 X1530.06787109375 Y0 I0 J10 F600'].join('\n')}\n`, d)), d.id).toEqual(['arc-ambiguous']);
      expect(run(`${[...prefix, 'G0 X1530 Y0', 'G3 X1530.1 Y0 I0 J10 F600'].join('\n')}\n`, d).report.blocked, d.id).toBe(false);
    }
  });
});

describe('arc uncertainty: a reported start is only known to its printed precision', () => {


  it('an absolute split full circle writes its start rounded: the next arc is measured from the written value', () => {
    // Y0.00004 is written as Y0 on the last sub-arc, so the board ends at Y0; G3 X0 Y0 is then a full circle on EN
    // (6.28 mm) and a zero-travel refusal on TG. Before the fix it was accepted as a 0.00004 mm arc.
    for (const d of [EN, TG]) {
      const r = run('G0 X0 Y0.00004\nG2 I1 F0.5\nG3 X0 Y0 I1 J0 F600\n', d);
      expect(r.lines.filter((l) => l.sourceLine === 2).at(-1)?.body, d.id).toMatch(/ Y0 /);
      expect(blocks(r), d.id).toEqual(['arc-ambiguous']);
      // Unsplit, the board stays at Y0.00004 and the short arc is decided (control).
      expect(run('G0 X0 Y0.00004\nG3 X0 Y0 I1 J0 F600\n', d).report.blocked, d.id).toBe(false);
      // A start that the split writes exactly keeps the arc decidable (control).
      expect(run('G0 X0 Y0.0001\nG2 I1 F0.5\nG3 X0 Y0 I1 J0 F600\n', d).report.blocked, d.id).toBe(false);
    }
  });
});
