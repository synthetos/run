import { TINYG_440, TINYG_EN } from '@synthetos/protocol';
import { expect, it } from 'vitest';
import { MOTION, blocks, run, withoutZeros } from './sanitizeHelpers.ts';

it('rejects a controller prefix before a realtime byte on the same line', () => {
  expect(blocks(run('$H!', TINYG_EN))).toEqual(['first-character']);
});

// Compare complete previews, including any retained lines and extents in a blocked job.
it.each([
  {
    name: 'comments, control bytes and malformed words before the program-end check',
    dialect: TINYG_EN,
    input: '%\r\nN100 G0 X1 (hold!)\rN101\nG0 X2 (a) G1\nG1 X3 ! (pause~)\nG92 064\nM2\nG1 X2 F600\x18\nG0 X4',
    options: {},
  },
  {
    name: 'manual tool change followed by a restart, split move, optional stop and held program end',
    dialect: TINYG_EN,
    input: ['S9000 M3', 'M8', 'T2 M6', 'N90 M4 S8000 G1 X30 F600 M1', 'M5 M9', 'M30'],
    options: { optionalStop: true },
  },
  {
    name: 'C14 changes output state before C22 inserts shutdown ahead of the final end',
    dialect: TINYG_440,
    input: 'M3 S1000\nM8\nT2 M6 M4\nM2\nG1 X30 F600 M1\nM30',
    options: { c14: true, c22: true },
  },
  {
    name: 'length filtering removes a split group then renumbers the remaining lines',
    dialect: { ...TINYG_EN, limits: { ...TINYG_EN.limits, maxLineBytes: 12 } },
    input: 'G21\nG1 X30 F600\nG0 X31\nM30',
    options: {},
  },
])('$name', ({ dialect, input, options }) => {
  expect(withoutZeros(run(input, dialect, options))).toMatchSnapshot();
});

it.each([
  { invalid: { ceilingSeconds: 1, k: 0 }, reason: 'ceilingSeconds must be from 2 to 20 (SAFETY §4.3)' },
  { invalid: { k: 0, maxVelocity: { X: 0 } }, reason: 'k must be in (0, 1] (SAFETY §4.3)' },
  { invalid: { maxVelocity: { Y: 0 }, feedrateMax: { X: -1 } }, reason: 'maxVelocity.Y must be a positive number' },
  { invalid: { feedrateMax: { X: -1 }, rotary: { A: { mode: 1, radiusMm: 0 } } }, reason: 'feedrateMax.X must be a positive number' },
  { invalid: { rotary: { A: { mode: 1, radiusMm: 0 } }, linear: { Z: 7 } }, reason: 'rotary.A.radiusMm must be a positive number' },
] as const)('validates motion before parsing and reports $reason first', ({ invalid, reason }) => {
  const motion = { ...MOTION, ...invalid } as typeof MOTION;
  expect(() => run('G0 X1', TINYG_EN, { motion })).toThrow(new RangeError(reason));
});
