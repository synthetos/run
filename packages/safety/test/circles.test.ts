/**
 * Full circles written with their end point, and very short arcs (sanitize/wordPlaces.ts). The board compares float32
 * positions: the same digits in the same state are the same number, so the arc is a whole circle. Two different words
 * are judged by their own difference and the roundings of the board. Everything else is refused as before.
 */
import { TINYG_440, TINYG_EN } from '@synthetos/protocol';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { enComputeArc } from '../../testkit/src/firmware/arcs.ts';
import type { MotionModel, StartState } from '../src/index.ts';
import { overrunBound } from '../src/overrun.ts';
import { readRoundings } from '../src/sanitize/wordPlaces.ts';
import { boardMm, boardNumber, boardTarget } from './boardNumber.ts';
import { blocks, MOTION, run, runs, START } from './sanitizeHelpers.ts';

const AT = 'X100.5 Y50.25';
const CIRCLE = `G2 ${AT} I5 F1000`;
const TURN = 2 * Math.PI;
const path = (r: ReturnType<typeof run>, line: number) => overrunBound(r.lines.filter((l) => l.sourceLine === line)).mmUpperBound;
const check = (...lines: readonly string[]) => run(`${lines.join('\n')}\n`, TINYG_EN);

describe('the same digits: a full circle', () => {
  it.each([
    ['G2', [`G0 ${AT}`, CIRCLE]],
    ['G3', [`G0 ${AT}`, `G3 ${AT} J-5 F1000`]],
    ['only X is written again', [`G0 ${AT}`, 'G2 X100.5 I5 F1000']],
    ['only X is written again, and Y is where the board says', ['G0 X100.5', 'G2 X100.5 I5 F1000']],
    ['the axes came one by one', ['G0 X100.5', 'G1 Y50.25 F1000', CIRCLE]],
    ['after an arc that ends there', ['G0 X90 Y50.25', `G2 ${AT} R8 F1000`, CIRCLE]],
    ['with lines between that move no X or Y', [`G0 ${AT}`, 'M3 S1000', 'G4 P1', 'G1 Z-1 F1000', 'M8', 'G20', 'G21', 'M5', 'M9', CIRCLE]],
    ['offsets named on the line of the move before', [`G55 G0 ${AT}`, CIRCLE]],
    ['the centre in G90.1', [`G0 ${AT}`, `G90.1 G2 ${AT} I105.5 J50.25 F1000`]],
  ])('%s', (_, lines) => {
    const r = check(...lines);
    expect(blocks(r)).toEqual([]);
    expect(path(r, lines.length)).toBeCloseTo(5 * TURN, 2);
  });

  it.each([
    ['G18', 'G0 Z-40.25 X100.5', 'G18 G2 X100.5 Z-40.25 I5 F1000'],
    ['G19', 'G0 Y50.25 Z-40.25', 'G19 G3 Y50.25 Z-40.25 J5 F1000'],
    ['inches', 'G20 G0 X3.957 Y1.978', 'G2 X3.957 Y1.978 I0.1968504 F40'],
  ])('%s', (_, move, circle) => {
    const r = check(move, circle);
    expect(blocks(r)).toEqual([]);
    expect(path(r, 2)).toBeCloseTo(5 * TURN, 2);
  });

  it('a helix down goes round once and ends at its Z', () => {
    const r = check(`G0 ${AT} Z0`, `G2 ${AT} Z-1 I5 F1000`);
    expect(blocks(r)).toEqual([]);
    expect(path(r, 2)).toBeCloseTo(Math.hypot(5 * TURN, 1), 2);
  });

  it('one circle after the other, also when the slow one is sent in pieces', () => {
    const r = check(`G0 ${AT}`, `G2 ${AT} I5 F10`, CIRCLE);
    expect(blocks(r)).toEqual([]);
    const pieces = r.lines.filter((l) => l.sourceLine === 2);
    expect(pieces.length).toBeGreaterThan(4);
    expect(pieces.at(-1)?.body).toContain(AT);
    expect(path(r, 3)).toBeCloseTo(5 * TURN, 2);
  });
});

describe('something else may have moved the axis or its offset: refused, as before', () => {
  it.each([
    'G92 X100.5 Y50.25', 'G92.1', 'G92.2', 'G92.3', 'G10 L2 P1 X1', 'G10 L20 P1 X100.5 Y50.25', 'G43.1 Z1', 'G49', 'G55', 'G54',
    'G28', 'G30', 'G53 G0 X100.5 Y50.25', 'G91 G0 X0\nG90', 'G91\nG90', 'T1 M6', 'M0', 'M1',
  ])('%s', (between) => {
    // Where the line leaves the start somewhere else altogether, the end point is off the circle.
    const elsewhere = ['G10 L2 P1 X1', 'G28', 'G30'].includes(between);
    expect(blocks(check(`G0 ${AT}`, between, CIRCLE))).toEqual([elsewhere ? 'malformed' : 'arc-ambiguous']);
  });

  it.each([
    ['the first move of the file', [CIRCLE]],
    ['Y never written, and written on the arc', ['G0 X100.5', CIRCLE]],
  ])('%s', (_, lines) => {
    const start = { ...START, machine: { X: 100.5, Y: 50.25, Z: 0, A: 0, B: 0, C: 0 } };
    expect(blocks(run(`${lines.join('\n')}\n`, TINYG_EN, { start }))).toEqual(['arc-ambiguous']);
  });

  it.each([
    ['a stop on the line of the move', [`G0 ${AT} M0`, CIRCLE]],
    ['the other unit', ['G20 G0 X3.957 Y1.978', 'G21 G2 X100.5078 Y50.2412 I5 F1000']],
    ['turns as well', [`G0 ${AT}`, `G2 ${AT} I5 P0 F1000`]],
    ['a distance', [`G0 ${AT}`, 'G91 G2 X0 Y0 I5 F1000']],
    // The pieces of the slow circle write Y as 50.25, and the word is another one.
    ['an axis that the pieces of a slow circle wrote anew', ['G0 X100.5 Y50.25004', 'G2 X100.5 I5 F10', 'G2 X100.5 Y50.25004 I5 F1000']],
  ])('%s', (_, lines) => {
    expect(blocks(check(...lines))).toEqual(['arc-ambiguous']);
  });

  it('a board that compares angles is judged as before', () => {
    expect(blocks(run(`G0 ${AT}\n${CIRCLE}\n`, TINYG_440))).toEqual(['arc-ambiguous']);
  });

  it('R to the start stays refused', () => {
    expect(blocks(check(`G0 ${AT}`, `G2 ${AT} R5 F1000`))).toEqual(['arc-radius-closed']);
  });
});

describe('the board reads digits, not values', () => {
  it('a trailing zero can make another number of it', () => {
    expect(boardNumber('380.7')).not.toBe(boardNumber('380.70'));
    expect(Math.abs(boardNumber('380.7') - boardNumber('380.70'))).toBeGreaterThan(1e-5);
    expect(boardNumber('1.0')).toBe(1);
  });

  it('so the same value in other digits is no proof of a full circle', () => {
    expect(blocks(check('G0 X380.7 Y0', 'G2 X380.70 Y0 I5 F1000'))).toEqual(['arc-ambiguous']);
    // Near zero no rounding reaches the 0.00001 mm of the board's own comparison.
    expect(blocks(check('G0 X1 Y0', 'G2 X1.0 Y0 I5 F1000'))).toEqual([]);
    expect(blocks(check('G0 X0 Y0', 'G2 X0.0 Y0 I5 F1000'))).toEqual([]);
  });

  it('a tool offset that is not known on the other axis: judged by the positions', () => {
    const lines = 'G0 X100.5\nG2 X100.5 I5 F1000\n';
    const toolOffset = { X: 0, Z: 0, A: 0, B: 0, C: 0 };
    expect(blocks(run(lines, TINYG_EN, { start: { ...START, toolOffset } }))).toEqual(['arc-ambiguous']);
    expect(blocks(run(lines, TINYG_EN, { start: { ...START, toolOffset: { ...toolOffset, Y: 0 } } }))).toEqual([]);
  });

  it.each([['12', 1], ['1.5', 3], ['1.25', 3], ['1.125', 5], ['-17.4257', 3], ['.12345', 5], ['1.1234567', 7], ['12345.67890', null]])(
    'reading %s takes %s roundings', (text, count) => { expect(readRoundings(text)).toBe(count); });

  it('the count covers what reading a word really loses', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 999_999_999 }), fc.integer({ min: 0, max: 8 }), (digits, decimals) => {
      const padded = String(digits).padStart(decimals + 1, '0').slice(-9).padStart(decimals + 1, '0');
      const text = decimals === 0 ? padded : `${padded.slice(0, -decimals)}.${padded.slice(-decimals)}`;
      const count = readRoundings(text);
      expect(count).not.toBeNull();
      expect(Math.abs(boardNumber(text) - Number(text))).toBeLessThanOrEqual((count as number) * 2 ** -24 * Number(text) * (1 + 1e-6));
    }), { numRuns: runs(3000) });
  });

  it('more digits than the board keeps: judged by the positions', () => {
    expect(blocks(check('G0 X100.12345678 Y0', 'G2 X100.12355678 Y0 J50 F1000'))).toEqual(['arc-ambiguous']);
  });
});

describe('one cause, one finding', () => {
  it('the lines after a refused arc are judged from its end point', () => {
    const r = check(CIRCLE, 'G1 X5 F1000', 'G1 X7 Y9', 'G2 X9 Y9 I1');
    expect(r.report.entries.filter((e) => e.severity === 'block').map((e) => e.line)).toEqual([1]);
  });

  it('also after one the board would refuse', () => {
    const r = check('G0 X0 Y0', 'G2 X10 Y0 I1 F1000', 'G1 X12 Y9', 'G2 X14 Y9 I1');
    expect(r.report.entries.filter((e) => e.severity === 'block').map((e) => [e.line, e.rule])).toEqual([[2, 'malformed']]);
  });
});

/** No arc is sent in pieces: the line as written is what the board gets. */
const FAST: MotionModel = {
  ...MOTION, ceilingSeconds: 20,
  maxVelocity: { X: 1e6, Y: 1e6, Z: 1e6, A: 1e6, B: 1e6, C: 1e6 }, feedrateMax: { X: 1e6, Y: 1e6, Z: 1e6, A: 1e6, B: 1e6, C: 1e6 },
};

interface Drawn { inch: boolean; offset: number; tool: number; decimals: number; x: number; y: number; r: number; angle: number; gapMm: number; clockwise: boolean }
const drawn: fc.Arbitrary<Drawn> = fc.record({
  inch: fc.boolean(),
  offset: fc.double({ min: -500, max: 500, noNaN: true }),
  tool: fc.constantFrom(0, 0, 12.345),
  decimals: fc.integer({ min: 2, max: 6 }),
  x: fc.double({ min: 0, max: 999, noNaN: true }),
  y: fc.double({ min: 0, max: 999, noNaN: true }),
  r: fc.double({ min: -1, max: 2.3, noNaN: true }).map((e) => 10 ** e),
  angle: fc.double({ min: 0, max: TURN, noNaN: true }),
  // Along the arc; below zero the end lies behind the start, and the board goes round almost the whole circle.
  gapMm: fc.oneof(fc.constant(0), fc.double({ min: -6, max: -1, noNaN: true }).chain((e) => fc.constantFrom(10 ** e, -(10 ** e)))),
  clockwise: fc.boolean(),
});

/** The lines, what the board makes of them, and whether both ends have the same digits. */
function lay(d: Drawn) {
  const unit = d.inch ? 25.4 : 1;
  const digits = Math.min(d.decimals, 6);
  const word = (mm: number) => (mm / unit).toFixed(digits);
  const at = { inch: d.inch, offset: d.offset, tool: d.tool };
  const start = [word(d.x), word(d.y)] as const;
  const centre = [word(-d.r * Math.sin(d.angle)), word(-d.r * Math.cos(d.angle))] as const;
  const end = d.angle + (d.clockwise ? 1 : -1) * (d.gapMm / d.r);
  const to = d.gapMm === 0 ? start : [
    word(Number(start[0]) * unit + d.r * (Math.sin(end) - Math.sin(d.angle))),
    word(Number(start[1]) * unit + d.r * (Math.cos(end) - Math.cos(d.angle))),
  ] as const;
  const board = enComputeArc({
    from: [boardTarget(start[0], at), boardTarget(start[1], { ...at, tool: 0 }), 0, 0, 0, 0],
    to: [boardTarget(to[0], at), boardTarget(to[1], { ...at, tool: 0 }), 0, 0, 0, 0],
    i: boardMm(centre[0], d.inch), j: boardMm(centre[1], d.inch), clockwise: d.clockwise, fullCircle: false, rotations: 0,
  });
  const text = `${d.inch ? 'G20' : 'G21'}\nG0 X${start[0]} Y${start[1]}\n${d.clockwise ? 'G2' : 'G3'} X${to[0]} Y${to[1]} I${centre[0]} J${centre[1]} F30000\n`;
  const offsets = { X: d.offset, Y: d.offset, Z: 0, A: 0, B: 0, C: 0 };
  const state: StartState = { ...START, wcsOffsets: { ...START.wcsOffsets, G54: offsets } as NonNullable<StartState['wcsOffsets']>, toolOffset: { X: d.tool, Y: 0, Z: 0, A: 0, B: 0, C: 0 } };
  return { text, state, board, same: start[0] === to[0] && start[1] === to[1] };
}

describe('against the float32 sums of the board', () => {
  it('what is let through runs as it was modelled, and every full circle is let through', () => {
    const seen = { full: 0, short: 0, almostFull: 0, refused: 0 };
    fc.assert(fc.property(drawn, (d) => {
      const { text, state, board, same } = lay(d);
      const r = run(text, TINYG_EN, { start: state, motion: FAST });
      const rules = blocks(r);
      if (rules.length > 0) {
        seen.refused += 1;
        // The digits of a tiny centre can miss the circle: that is another refusal.
        if (same) expect(rules, text).not.toContain('arc-ambiguous');
        return;
      }
      expect(board.ok, text).toBe(true);
      if (!board.ok) return;
      const modelled = path(r, 3);
      // Half a turn is the difference between a short arc and a whole circle; the rest is rounding.
      expect(Math.abs(board.path.length - modelled), text).toBeLessThan(Math.PI * board.path.radius * 0.01 + 1e-3);
      if (same) { expect(Math.abs(board.path.sweep), text).toBeCloseTo(TURN, 5); seen.full += 1; }
      else if (Math.abs(board.path.sweep) > Math.PI) seen.almostFull += 1;
      else seen.short += 1;
    }), { numRuns: runs(6000), seed: 20270101 });
    if (runs(6000) === 6000) for (const count of Object.values(seen)) expect(count, JSON.stringify(seen)).toBeGreaterThan(200);
  });
});
