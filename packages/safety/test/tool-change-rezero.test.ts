/**
 * The check of the rest of a job after a Z zero at a tool change (SAFETY H74): the offsets the board reported then are
 * in force from the tool-change line on, and a G92 shift that changes before the next cut is named.
 */
import { TINYG_EN } from '@synthetos/protocol';
import { describe, expect, it } from 'vitest';
import type { OffsetsAtChange, SanitizeResult } from '../src/index.ts';
import { run, START } from './sanitizeHelpers.ts';

const NONE = { X: 0, Y: 0, Z: 0, A: 0, B: 0, C: 0 };
/** Zeroed in G54 at the tool change, which is always on line 3 here. */
const at = (z: number, g92Z = 0): OffsetsAtChange => ({ line: 3, system: 'G54', z, g92: { ...NONE, Z: g92Z } });
const check = (before: string, after: string, rezero?: OffsetsAtChange, start = START): SanitizeResult => {
  const r = run(`G21 G90 G17\n${before}\nT1 M6\n${after}\nM30\n`, TINYG_EN, { start, ...(rezero === undefined ? {} : { rezero }) });
  expect(r.report.blocked, JSON.stringify(r.report.entries)).toBe(false);
  return r;
};
const zOn = (r: SanitizeResult, line: number) => r.extents.find((e) => e.line === line)?.extent.Z;

describe('where the lines go', () => {
  it('the lines before the change keep the offsets of Start, the ones from it on have the new one', () => {
    const r = check('G1 Z5 F500', 'G1 Z1\nG1 Z2', at(-7));
    expect(zOn(r, 2)).toEqual({ min: 0, max: 5 });
    expect(zOn(r, 4)?.min).toBeCloseTo(-6, 6);
    expect(zOn(r, 5)?.max).toBeCloseTo(-5, 6);
  });

  it('another system than the active one', () => {
    const r = check('G55', 'G1 Z1 F500\nG54\nG1 Z1', at(-7));
    expect(zOn(r, 4)?.max).toBeCloseTo(1, 6);
    expect(zOn(r, 6)?.min).toBeCloseTo(-6, 6);
  });

  it('the G92 in force is the reported one, whatever the file made of it', () => {
    expect(zOn(check('G92 Z0', 'G1 Z1 F500', at(-7, 3)), 4)?.min).toBeCloseTo(-3, 6);
    expect(zOn(check('G92 Z8', 'G1 Z1 F500', at(-7)), 4)?.min).toBeCloseTo(-6, 6);
  });

  it('an offset that was not known at Start is known after the zero', () => {
    const start = { ...START, wcsOffsets: { ...START.wcsOffsets, G54: { X: 0, Y: 0, A: 0, B: 0, C: 0 } } };
    const r = check('G0 X1', 'G53 G0 Z0\nG1 Z1 F500', at(-7), start);
    expect(zOn(r, 5)?.min).toBeCloseTo(-6, 6);
  });
});

describe('a G92 that sets Z where the tool was jogged to', () => {
  it('is not known, until the file has sent Z somewhere itself', () => {
    expect(zOn(check('G0 X1', 'G92 Z0\nG1 Z1 F500', at(-7)), 5)).toBeNull();
    expect(zOn(check('G0 X1', 'G91\nG1 Z1 F500\nG90\nG92 Z0\nG1 Z1', at(-7)), 8)).toBeNull();
    expect(zOn(check('G0 X1', 'G1 Z1 F500\nG92 Z0\nG1 Z1', at(-7)), 6)?.max).toBeCloseTo(-5, 6);
    expect(zOn(check('G0 X1', 'G53 G0 Z-2\nG92 Z0\nG1 Z1 F500', at(-7)), 6)?.max).toBeCloseTo(-1, 6);
  });

  it('G92 in X says nothing about Z, and without a zero nothing changes', () => {
    expect(zOn(check('G0 X1', 'G92 X0\nG1 Z1 F500', at(-7)), 5)?.min).toBeCloseTo(-6, 6);
    expect(zOn(check('G0 X1', 'G92 Z0\nG1 Z1 F500'), 5)?.max).toBeCloseTo(1, 6);
  });
});

/**
 * 450.07 to 450.09 skip the Z word, so the file is refused at load (droppedAxisWords.test.ts), and 440.21 gets no file
 * with a tool change. For a board whose data does not list the code, the line still takes the shift away.
 */
it.each(['G92.1', 'G92.2'])('%s with a Z word: refused at load, or else the line that changes the shift', (code) => {
  const text = `G21 G90 G17\nG92 Z2\nT1 M6\n${code} Z0\nG1 Z1 F500\nM30\n`;
  const refused = run(text, TINYG_EN).report.entries.filter((e) => e.severity === 'block');
  expect(refused).toMatchObject([{ line: 4, rule: 'modal-conflict', message: `Z is beside ${code}. The board would skip the move. Put ${code} on its own line.` }]);
  const { job } = TINYG_EN.gcode;
  if (!job) throw new Error('Missing job data');
  const board = { ...TINYG_EN, gcode: { ...TINYG_EN.gcode, job: { ...job, dropsAxisWords: [] } } };
  const r = run(text, board, { rezero: at(-7, -2) });
  expect(r.report.blocked, JSON.stringify(r.report.entries)).toBe(false);
  expect(r.zeroLost).toEqual({ line: 4, by: 'shift' });
});

describe('the line that changes the shift before a cut by the zero', () => {
  it.each([
    { label: 'G92.1', before: 'G92 Z2', after: 'G92.1\nG1 Z1 F500', rezero: at(-7, -2), lost: 4 },
    { label: 'G92.2', before: 'G92 Z2', after: 'G92.2\nG1 Z1 F500', rezero: at(-7, -2), lost: 4 },
    { label: 'G92.2 and back with G92.3', before: 'G92 Z2', after: 'G92.2\nG92.3\nG1 Z1 F500', rezero: at(-7, -2), lost: undefined },
    { label: 'a G92 of before the change, switched on by G92.3', before: 'G92 Z2', after: 'G92.3\nG1 Z1 F500', rezero: at(-7), lost: 4 },
    { label: 'the last of two', before: 'G92 Z2', after: 'G92.2\nG92.1\nG1 Z1 F500', rezero: at(-7, -2), lost: 5 },
    { label: 'no shift to take away', before: 'G0 X1', after: 'G92.1\nG1 Z1 F500', rezero: at(-7), lost: undefined },
    { label: 'G92 in X', before: 'G0 X1', after: 'G92 X5\nG1 Z1 F500', rezero: at(-7), lost: undefined },
    { label: 'no cut after it', before: 'G92 Z2', after: 'G1 Z1 F500\nG92.1\nG1 X2', rezero: at(-7, -2), lost: undefined },
    { label: 'only a move in machine coordinates after it', before: 'G92 Z2', after: 'G92.1\nG53 G0 Z0', rezero: at(-7, -2), lost: undefined },
    { label: 'the file sets Z itself after it', before: 'G92 Z2', after: 'G92.1\nG92 Z0\nG1 Z1 F500', rezero: at(-7, -2), lost: undefined },
    { label: 'the next tool change comes first', before: 'G92 Z2', after: 'G92.1\nT2 M6\nG1 Z1 F500', rezero: at(-7, -2), lost: undefined },
    { label: 'the file sets Z itself, then takes that away', before: 'G92 Z2', after: 'G1 Z1 F500\nG92 Z0\nG92.1\nG1 Z1', rezero: at(-7, -2), lost: 6 },
    { label: 'the file sets Z itself, then switches that off', before: 'G92 Z2', after: 'G1 Z1 F500\nG92 Z0\nG92.2\nG1 Z1', rezero: at(-7, -2), lost: 6 },
    { label: 'the file sets Z itself, off and on again', before: 'G92 Z2', after: 'G1 Z1 F500\nG92 Z0\nG92.2\nG92.3\nG1 Z1', rezero: at(-7, -2), lost: undefined },
    { label: 'the file sets Z itself, off, and G92 in X brings it back', before: 'G92 Z2', after: 'G1 Z1 F500\nG92 Z0\nG92.2\nG92 X0\nG1 Z1', rezero: at(-7, -2), lost: undefined },
    { label: 'the file sets Z itself, and nothing is left to take away', before: 'G0 X1', after: 'G1 Z1 F500\nG92 Z0\nG92.1\nG1 Z1', rezero: at(-7), lost: undefined },
    { label: 'the next change, not zeroed, goes on with this zero', before: 'G92 Z2', after: 'G92.1\nT2 M6\nG1 Z1 F500', rezero: { ...at(-7, -2), resumed: 5 }, lost: 4 },
    { label: 'the change after that one comes first', before: 'G92 Z2', after: 'G92.1\nT2 M6\nT3 M6\nG1 Z1 F500', rezero: { ...at(-7, -2), resumed: 5 }, lost: undefined },
    { label: 'a cut in another system says nothing about this zero', before: 'G92 Z2', after: 'G55\nG92.1\nT2 M6\nG1 Z1 F500', rezero: { ...at(-7, -2), resumed: 6 }, lost: undefined },
    { label: 'no zero at the change', before: 'G92 Z2', after: 'G92.1\nG1 Z1 F500', rezero: undefined, lost: undefined },
  ])('$label', ({ before, after, rezero, lost }) => {
    expect(check(before, after, rezero).zeroLost).toEqual(lost === undefined ? undefined : { line: lost, by: 'shift' });
  });


  it.each([
    { label: 'G49', before: 'G43.1 Z3', after: 'G49\nG1 Z1 F500', lost: { line: 4, by: 'tool' } },
    { label: 'G49 on the line of the cut', before: 'G43.1 Z3', after: 'G49 G1 Z1 F500', lost: { line: 4, by: 'tool' } },
    { label: 'G49 with no tool length', before: 'G0 X1', after: 'G49\nG1 Z1 F500', lost: undefined },
    { label: 'G43.1 and back', before: 'G0 X1', after: 'G43.1 Z3\nG49\nG1 Z1 F500', lost: undefined },
    { label: 'G43.1 in X', before: 'G0 X1', after: 'G43.1 X3\nG1 Z1 F500', lost: undefined },
    { label: 'G43.1, then G92 Z: the file sets Z itself', before: 'G0 X1', after: 'G43.1 Z3\nG92 Z0\nG1 Z1 F500', lost: undefined },
    { label: 'G43.1 Z with G92.1 on one line: that Z is the tool length', before: 'G0 X1', after: 'G43.1 Z3 G92.1\nG1 Z1 F500', lost: { line: 4, by: 'tool' } },
    { label: 'G10 L2', before: 'G0 X1', after: 'G10 L2 P1 Z-10\nG1 Z1 F500', lost: { line: 4, by: 'offset' } },
    { label: 'G10 L2 with the value that is there', before: 'G0 X1', after: 'G10 L2 P1 Z-7\nG1 Z1 F500', lost: undefined },
    { label: 'G10 for another system', before: 'G0 X1', after: 'G10 L2 P2 Z-10\nG1 Z1 F500', lost: undefined },
    { label: 'a tool length and a G10 that make up for each other', before: 'G0 X1', after: 'G43.1 Z3\nG10 L2 P1 Z-10\nG1 Z1 F500', lost: undefined },
  ])('tool length or saved offset: $label', ({ before, after, lost }) => {
    expect(check(before, after, at(-7)).zeroLost).toEqual(lost);
  });

  it.each([
    { label: 'the length, then the offset', after: 'G43.1 Z3\nG10 L2 P1 Z-10.5\nG1 Z1 F500', lost: { line: 5, by: 'offset' } },
    { label: 'the offset, then the length', after: 'G10 L2 P1 Z-10.5\nG43.1 Z3\nG1 Z1 F500', lost: { line: 5, by: 'tool' } },
  ])('two lines that move the zero: the last one is named: $label', ({ after, lost }) => {
    expect(check('G0 X1', after, at(-7)).zeroLost).toEqual(lost);
  });

  /** TL-1: G43.1 in force at the change; G49 is the cause, and the G10 in X moves nothing in Z. */
  it('names the line that moved the zero, not a later one that left it alone', () => {
    expect(check('G43.1 Z2.54', 'G49\nG10 L2 P1 X2\nG1 Z1 F500', at(-7)).zeroLost).toEqual({ line: 4, by: 'tool' });
    expect(check('G43.1 Z2.54', 'G49\nG49\nG1 Z1 F500', at(-7)).zeroLost).toEqual({ line: 4, by: 'tool' });
  });

  it('G92 Z pauses the check of the tool length and the saved offset too, until it is taken away', () => {
    expect(check('G43.1 Z3', 'G1 Z1 F500\nG92 Z0\nG92.1\nG49\nG1 Z1', at(-7)).zeroLost).toEqual({ line: 7, by: 'tool' });
    expect(check('G0 X1', 'G1 Z1 F500\nG92 Z0\nG92.1\nG10 L2 P1 Z-10\nG1 Z1', at(-7)).zeroLost).toEqual({ line: 7, by: 'offset' });
  });

  /** The bench's two G10 L20 files: old zero -10, new one -5, and where G0 Z5 goes after G10 L20 P1 Z0. */
  it.each([{ up: 10, height: 5 }, { up: 7, height: 2 }])('G10 L20 after the change at Z$up counts the moved zero once', ({ up, height }) => {
    const start = { ...START, wcsOffsets: { ...START.wcsOffsets, G54: { X: 0, Y: 0, Z: -10 } } };
    const r = run(`G21 G90 G17 G54\nG0 Z${up}\nG1 X1 F600\nT2 M6\nG10 L20 P1 Z0\nG1 Z-1 F300\nG1 X2 F300\nG0 Z5\nM30\n`, TINYG_EN, { start, rezero: { ...at(-5), line: 4 } });
    expect(zOn(r, 8)?.max).toBeCloseTo(height, 6);
  });

  it('a tool length that is not known, taken away', () => {
    const start = { ...START, toolOffset: { X: 0, Y: 0 } };
    expect(run('G21 G90 G17\nG0 X1\nT1 M6\nG49\nG1 Z1 F500\nM30\n', TINYG_EN, { start, rezero: at(-7) }).zeroLost).toEqual({ line: 4, by: 'tool' });
  });

  it('a kept G92 whose value is not known, switched on', () => {
    const start = { ...START, g92: { offsets: { X: 0, Y: 0 }, active: false } };
    const r = run('G21 G90 G17\nG0 X1\nT1 M6\nG92.3\nG53 G0 Z0\nG2 X2 I0.5 J0 Z1 F500\nM30\n', TINYG_EN, { start, rezero: at(-7) });
    expect([r.zeroLost, r.report.entries.filter((e) => e.severity === 'block').map((e) => e.line)]).toEqual([undefined, [6]]);
  });

  it('a board that reports no rotary axes', () => {
    const rezero: OffsetsAtChange = { ...at(-7), g92: { X: 0, Y: 0, Z: 0 } };
    expect(zOn(check('G92 Z8', 'G1 Z1 F500', rezero), 4)?.min).toBeCloseTo(-6, 6);
  });
});
