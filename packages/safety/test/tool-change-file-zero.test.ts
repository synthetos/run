/** A tool change names the first line after it with which the file sets Z itself, before a cut by that zero (SAFETY H74). */
import { TINYG_EN } from '@synthetos/protocol';
import { describe, expect, it } from 'vitest';
import type { OffsetsAtChange } from '../src/sanitize/types.ts';
import { run } from './sanitizeHelpers.ts';

const CUT = 'G1 Z1 F500';
/** T1 is on line 3, so what comes after it starts on line 4. */
const job = (before: string, after: string, options: Parameters<typeof run>[2] = {}) => {
  const r = run(`G21 G90 G17\n${before}\nT1 M6\n${after}\nM30\n`, TINYG_EN, options);
  expect(r.report.blocked, JSON.stringify(r.report.entries)).toBe(false);
  return r;
};
const setBy = (before: string, after: string) =>
  job(before, after).lines.filter((l) => l.toolChange !== undefined).map((l) => l.toolChange?.zSetBy);

describe('the file sets Z itself after the change', () => {
  it.each([
    { label: 'G43.1', before: 'G0 X1', after: `G43.1 Z3\n${CUT}`, by: { line: 4, code: 'G43.1' } },
    { label: 'G49 takes a length away', before: 'G43.1 Z3', after: `G49\n${CUT}`, by: { line: 4, code: 'G49' } },
    { label: 'G49 on the line of the cut', before: 'G43.1 Z3', after: `G49 ${CUT}`, by: { line: 4, code: 'G49' } },
    { label: 'G10 L2', before: 'G0 X1', after: `G10 L2 P1 Z-10\n${CUT}`, by: { line: 4, code: 'G10' } },
    { label: 'G10 L20', before: 'G0 X1', after: `G10 L20 P1 Z0\n${CUT}`, by: { line: 4, code: 'G10' } },
    { label: 'the first of two: the length', before: 'G0 X1', after: `G43.1 Z3\nG10 L2 P1 Z-10\n${CUT}`, by: { line: 4, code: 'G43.1' } },
    { label: 'the first of two: the offset', before: 'G0 X1', after: `G10 L2 P1 Z-10\nG43.1 Z3\n${CUT}`, by: { line: 4, code: 'G10' } },
    { label: 'the first of two lengths', before: 'G0 X1', after: `G43.1 Z3\nG43.1 Z4\n${CUT}`, by: { line: 4, code: 'G43.1' } },
    { label: 'between two cuts', before: 'G43.1 Z3', after: `${CUT}\nG49\nG1 Z0`, by: { line: 5, code: 'G49' } },
  ])('$label', ({ before, after, by }) => {
    expect(setBy(before, after)).toEqual([by]);
  });

  it('on the line of the change', () => {
    const r = run(`G21 G90 G17\nT1 M6 G43.1 Z3\n${CUT}\nM30\n`, TINYG_EN);
    expect(r.lines.find((l) => l.toolChange !== undefined)?.toolChange?.zSetBy).toEqual({ line: 2, code: 'G43.1' });
  });
});

describe('it does not', () => {
  it.each([
    { label: 'nothing but cuts', before: 'G0 X1', after: CUT },
    { label: 'G49 with no length in force', before: 'G0 X1', after: `G49\n${CUT}` },
    { label: 'the same length again', before: 'G43.1 Z3', after: `G43.1 Z3\n${CUT}` },
    { label: 'a length and back', before: 'G0 X1', after: `G43.1 Z3\nG49\n${CUT}` },
    { label: 'a length in X', before: 'G0 X1', after: `G43.1 X3\n${CUT}` },
    { label: 'G10 in X', before: 'G0 X1', after: `G10 L2 P1 X5\n${CUT}` },
    { label: 'G10 for another system', before: 'G0 X1', after: `G10 L2 P2 Z-10\n${CUT}` },
    { label: 'after the last cut', before: 'G43.1 Z3', after: `${CUT}\nG49\nG0 X2` },
    { label: 'before the change only', before: 'G43.1 Z3', after: CUT },
  ])('$label', ({ before, after }) => {
    expect(setBy(before, after)).toEqual([undefined]);
  });
});

it('each change has its own', () => {
  expect(setBy('G0 X1', `${CUT}\nT2 M6\nG43.1 Z3\n${CUT}\nT3 M6\n${CUT}`)).toEqual([undefined, { line: 6, code: 'G43.1' }, undefined]);
});

describe('a later change without a zero: what the file sets itself there is not a lost zero', () => {
  const rezero = (resumed: number): OffsetsAtChange => ({ line: 3, system: 'G54', z: -7, g92: { X: 0, Y: 0, Z: 0, A: 0, B: 0, C: 0 }, resumed });
  it.each([
    { label: 'G49 before the change', before: 'G43.1 Z3', after: `${CUT}\nG49\nT2 M6\n${CUT}`, resumed: 6, lost: { line: 5, by: 'tool' } },
    { label: 'G49 before the change, then the harmless one', before: 'G43.1 Z3', after: `${CUT}\nG49\nT2 M6\nG49\n${CUT}`, resumed: 6, lost: { line: 5, by: 'tool' } },
    { label: 'G49 before the change, a length and back after it', before: 'G43.1 Z3', after: `${CUT}\nG49\nT2 M6\nG43.1 Z5\nG49\n${CUT}`, resumed: 6, lost: { line: 8, by: 'tool' } },
    { label: 'G49 before the change, the length of the new tool after it', before: 'G43.1 Z3', after: `${CUT}\nG49\nT2 M6\nG43.1 Z5\n${CUT}`, resumed: 6, lost: undefined },
    { label: 'G43.1 after the change', before: 'G0 X1', after: `${CUT}\nT2 M6\nG43.1 Z3\n${CUT}`, resumed: 5, lost: undefined },
    { label: 'G10 after the change', before: 'G0 X1', after: `${CUT}\nT2 M6\nG10 L2 P1 Z-10\n${CUT}`, resumed: 5, lost: undefined },
    { label: 'G10 before the change', before: 'G0 X1', after: `${CUT}\nG10 L2 P1 Z-10\nT2 M6\n${CUT}`, resumed: 6, lost: { line: 5, by: 'offset' } },
    { label: 'a shift taken away is still one, with a length set after it', before: 'G0 X1', after: `${CUT}\nG92.1\nT2 M6\nG43.1 Z3\n${CUT}`, resumed: 6, lost: { line: 5, by: 'shift' }, shifted: true },
  ])('$label', ({ before, after, resumed, lost, shifted }) => {
    const at = rezero(resumed);
    expect(job(before, after, { rezero: shifted ? { ...at, g92: { ...at.g92, Z: -2 } } : at }).zeroLost).toEqual(lost);
  });
});
