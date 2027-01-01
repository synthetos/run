/** The work zeros a file takes its places from: those that must be right before Start. */
import { TINYG_440, TINYG_EN } from '@synthetos/protocol';
import { expect, it } from 'vitest';
import { zeroAxes } from '../src/sanitize/usedZeros.ts';
import { run } from './sanitizeHelpers.ts';

it.each<[string, string, unknown]>([
  ['each axis that is named in a move', 'G0 X1\nG1 Z1 F100', [{ system: 'G54', axes: ['X', 'Z'] }]],
  ['by system, in the order of the file', 'G55\nG0 X1\nG54\nG0 Y1\nG55\nG0 Z1', [{ system: 'G55', axes: ['X', 'Z'] }, { system: 'G54', axes: ['Y'] }]],
  ['an arc takes both axes of its plane', 'G0 X0 Y0\nG55\nG2 I1 J0 F100', [{ system: 'G54', axes: ['X', 'Y'] }, { system: 'G55', axes: ['X', 'Y'] }]],
  ['also in XZ', 'G0 X0 Y0 Z5\nG55\nG18\nG2 X1 I0.5 K0 F100', [{ system: 'G54', axes: ['X', 'Y', 'Z'] }, { system: 'G55', axes: ['X', 'Z'] }]],
  ['G28 by way of a work place', 'G28 Z1', [{ system: 'G54', axes: ['Z'] }]],
  ['relative moves, arcs among them', 'G91\nG0 X1\nG2 X1 I0.5 J0 F100', []],
  ['machine coordinates', 'G53 G0 Z1', []],
  ['an offset moves nothing', 'G10 L2 P2 Z1\nG92 X0', []],
  ['A, after X, Y and Z', 'G0 A10\nG1 X1 A20 F100', [{ system: 'G54', axes: ['X', 'A'] }]],
  ['A turned on from where it stands', 'G91\nG0 A10', []],
  ['B and C are not followed', 'G0 B10 C10', []],
])('%s', (_label, body, zeros) => {
  const result = run(`G21 G90 G17\n${body}\nM30\n`, TINYG_EN);
  expect(result.report.blocked, JSON.stringify(result.report.entries)).toBe(false);
  expect(result.zeros).toEqual(zeros);
});

it('an arc in G91 takes its centre from the zero under G90.1, and one in a plane that is not known can take any', () => {
  const arc = { plane: 'G17', arcDistance: 'G91.1', axisWords: [], isLinearMove: false, isArcMove: true, action: undefined, g53: false, distance: 'G91' } as const;
  expect(zeroAxes(arc)).toEqual([]);
  expect(zeroAxes({ ...arc, arcDistance: 'G90.1' })).toEqual(['X', 'Y']);
  expect(zeroAxes({ ...arc, distance: 'G90', plane: null })).toEqual(['X', 'Y', 'Z']);
});

it('a line that is not sent, and a board that takes no job, use none', () => {
  expect(run('G21 G90\nG0 X1 X2\nM30\n', TINYG_EN).zeros).toEqual([]);
  expect(run('G0 X1\n', { ...TINYG_440, gcode: { ...TINYG_440.gcode, job: null } }).zeros).toEqual([]);
});
