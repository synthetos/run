/**
 * Two arcs that TinyG 450.07 to 450.09 accepts and runs otherwise than written (the real parser and planner code, run
 * on a computer, 2027-01-01):
 * - #330 (N123): P beside an end point runs one turn too many. `G2 X1 Y1 I1 P1` cuts 450 degrees instead of 90.
 * - #331 (N124): R without another end point in the plane moves nothing, and the board counts Z as moved.
 */
import { TINYG_440, TINYG_EN } from '@synthetos/protocol';
import { describe, expect, it } from 'vitest';
import { blockFindingText } from '../src/sanitize/blockText.ts';
import { overrunBound } from '../src/overrun.ts';
import { blocks, run } from './sanitizeHelpers.ts';

const START = 'G0 X0 Y0 Z0\n';
const check = (body: string) => run(`${START}${body}\n`, TINYG_EN);
const ONE_TURN = 2 * Math.PI;

describe('P beside an end point (#330)', () => {
  it.each([
    'G2 X1 Y1 I1 P1 F100',
    'G3 X1 Y1 I1 P2 F100',
    'G2 X0 Y0 I1 P1 F100',
    'G2 X2 I1 P1 F100',
    'G2 Y0 I1 P1 F100',
    'G2 X1 Y1 R1 P1 F100',
    'G2 X1 Y1 Z-1 I1 P1 F100',
    'G91 G2 X1 Y1 I1 P1 F100',
    'G18 G2 X1 Z1 K1 P1 F100',
    'G19 G2 Z1 Y1 J1 P1 F100',
    'G20 G2 X1 Y1 I1 P1 F10',
  ])('%s is refused, with one finding', (body) => {
    expect(blocks(check(body))).toEqual(['arc-turns']);
  });

  it('the lines after it are not refused for it', () => {
    const r = check('G2 X1 Y1 I1 P1 F100\nG1 X5\nG2 X7 I1');
    expect(r.report.entries.filter((e) => e.severity === 'block').map((e) => e.line)).toEqual([2]);
  });

  it.each([
    ['G2 I1 P1 F100000', 1],
    ['G2 I1 P3 F100000', 3],
    ['G2 I1 F100000', 1],
    ['G3 J1 P2 F100000', 2],
    ['G18 G2 K1 P2 F100000', 2],
  ])('%s has no end point and keeps its turns', (body, turns) => {
    const r = check(body);
    expect(r.report.blocked).toBe(false);
    expect(overrunBound(r.lines.slice(1)).mmUpperBound).toBeCloseTo(turns * ONE_TURN, 2);
  });

  it('a helix with turns and no end point in the plane stays: Z is not one', () => {
    const r = check('G2 Z-1 I1 P2 F100000');
    expect(r.report.blocked).toBe(false);
    expect(overrunBound(r.lines.slice(1)).mmUpperBound).toBeCloseTo(Math.hypot(2 * ONE_TURN, 1), 2);
  });

  it('P0 beside an end point adds no turn, on the board either', () => {
    const r = check('G2 X1 Y1 I1 P0 F100000');
    expect(r.report.blocked).toBe(false);
    expect(overrunBound(r.lines.slice(1)).mmUpperBound).toBeCloseTo(ONE_TURN / 4, 2);
  });

  it('P0 alone is no arc at all, and part of a turn is no P', () => {
    expect(blocks(check('G2 I1 P0 F100'))).toEqual(['malformed']);
    expect(blocks(check('G2 X1 Y1 I1 P0.5 F100'))).toContain('bad-parameter');
  });

  it('is data of this firmware only', () => {
    expect(blocks(run(`${START}G2 X1 Y1 I1 P1 F100\n`, TINYG_440))).not.toContain('arc-turns');
  });
});

describe('R without another end point in the plane (#331)', () => {
  it.each([
    'G2 X0 Y0 Z1 R1 F100',
    'G3 X0 Y0 Z1 R1 F100',
    'G2 X0 Z1 R1 F100',
    'G2 Y0 Z1 R1 F100',
    'G2 Z1 R1 F100',
    'G2 X0 Y0 R1 F100',
    'G2 X0 Y0 Z1 R-1 F100',
    'G2 X0 Y0 Z1 R1 P1 F100',
    'G91 G2 X0 Y0 Z1 R1 F100',
    'G18 G2 X0 Z0 Y1 R1 F100',
  ])('%s is refused, with one finding', (body) => {
    expect(blocks(check(body))).toEqual(['arc-radius-closed']);
  });

  it('within rounding of its start it is refused as before', () => {
    expect(blocks(check('G2 X0.000001 Y0 Z1 R1 F100'))).toEqual(['arc-ambiguous']);
  });

  it('with another end point it runs', () => {
    expect(check('G2 X1 Y1 Z1 R1 F100').report.blocked).toBe(false);
  });
});

it('each says in one sentence what the board would do, and what to write', () => {
  const text = (body: string) => {
    const entry = check(body).report.entries.find((e) => e.severity === 'block');
    return blockFindingText(entry?.rule ?? '', entry?.message ?? '', 2, TINYG_EN.gcode.blocked);
  };
  expect(text('G2 X1 Y1 I1 P1 F100')).toBe('With an end point on the line, P makes this firmware cut one turn too many. Fix: Remove P, and put the full turns on a line of their own without an end point.');
  expect(text('G2 X0 Y0 Z1 R1 F100')).toBe('This arc with R ends where it starts, so this firmware skips it and then counts Z wrong. Fix: Use I and J for a full circle, or G1 for a move in Z alone.');
});
