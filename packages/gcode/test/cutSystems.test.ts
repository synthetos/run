/** Which work systems a file's feed moves use (cutSystems.ts). */
import { expect, it } from 'vitest';
import { TINYG_440, TINYG_EN } from '@synthetos/protocol';
import { interpretJob } from '../src/index.ts';
import { analyse, start } from './helpers.ts';

const cuts = (...lines: string[]) => analyse(['G21 G90', ...lines, ''].join('\n'), TINYG_EN, { start: start() }).analysis.cutSystems;

it.each<[string, string[], unknown]>([
  ['names none', ['G0 X1', 'G1 Z-1 F100', 'M30'], { systems: ['board'], known: true }],
  ['names one', ['G54', 'G1 Z-1 F100', 'M30'], { systems: ['G54'], known: true }],
  ['names it on the cutting line', ['G55 G1 Z-1 F100', 'M30'], { systems: ['G55'], known: true }],
  ['names it after the rapids', ['G0 Z5', 'G56', 'G1 Z-1 F100', 'M30'], { systems: ['G56'], known: true }],
  ['changes systems', ['G54', 'G1 Z-1 F100', 'G55', 'G2 X2 I1', 'M30'], { systems: ['G54', 'G55'], known: true }],
  ['cuts before it names one', ['G1 Z-1 F100', 'G54', 'G1 X3', 'M30'], { systems: ['board', 'G54'], known: true }],
  ['never cuts', ['G54', 'G0 X1', 'M30'], { systems: [], known: true }],
  ['feeds in machine coordinates only', ['G54', 'G53 G1 Z-1 F100', 'M30'], { systems: [], known: true }],
  ['writes the system it cuts in', ['G54', 'G10 L2 P1 Z-9', 'G1 Z-1 F100', 'M30'], { systems: ['G54'], known: false }],
  ['writes a system and names none', ['G10 L2 P1 Z-9', 'G1 Z-1 F100', 'M30'], { systems: ['board'], known: false }],
  ['writes another system', ['G54', 'G10 L2 P2 Z-9', 'G1 Z-1 F100', 'M30'], { systems: ['G54'], known: true }],
  ['writes its system after the last cut', ['G54', 'G1 Z-1 F100', 'G10 L2 P1 Z-9', 'M30'], { systems: ['G54'], known: true }],
])('a file that %s', (_name, lines, expected) => {
  expect(cuts(...lines)).toEqual(expected);
});

it('after a program end inside the file the system is the board\'s default, which the file does not say', () => {
  expect(cuts('G55', 'G1 Z-1 F100', 'M30', 'G1 X2 F100', 'M30').known).toBe(false);
});

it('an analysis that never ran knows nothing', () => {
  const { sanitized } = analyse('G21 G90\nG1 X1 F100\n', TINYG_440, { start: start() });
  expect(interpretJob(sanitized, TINYG_EN, { start: start() }).cutSystems).toEqual({ systems: [], known: false });
});

it.each<[string, string[], object]>([
  ['moves its zero with G92', ['G92 Z10'], { known: false, moves: true }],
  ['sets its zero with G92 where the tool starts', ['G92 X0 Y0 Z0'], { known: false, moves: true }],
  ['moves its zero with G92 after it wrote it', ['G10 L2 P1 Z-9', 'G92 Z10'], { known: false }],
  ['moves its zero with G92 after it took the tool length away', ['G49', 'G92 Z10'], { known: false }],
  ['takes up the stored G92 with a G92 without axes', ['G92'], { known: false }],
  ['takes up the stored G92 with G92.3', ['G92.3'], { known: false }],
  ['sets a tool length', ['G43.1 Z4'], { known: false, moves: true }],
  ['moves only a rotary axis', ['G92 A0'], { known: true }],
  ['sets a tool length for a rotary axis only', ['G43.1 A4'], { known: true }],
  ['takes the board\'s G92 away', ['G92.1'], { known: true, clears: true }],
  ['suspends the board\'s G92', ['G92.2'], { known: true, clears: true }],
  ['takes the board\'s tool length away', ['G49'], { known: true, clears: true }],
  ['takes its own G92 away', ['G92 Z10', 'G92.1'], { known: true, clears: true }],
  ['takes its own tool length away', ['G43.1 Z5', 'G49'], { known: true, clears: true }],
  ['suspends its G92 and takes it up again', ['G92 Z10', 'G92.2', 'G92.3'], { known: false, moves: true }],
  ['suspends its G92, and a rotary G92 takes it up again', ['G92 Z10', 'G92.2', 'G92 A0'], { known: false, moves: true }],
])('a file that %s before the cut', (_name, lines, expected) => {
  const { shift: _shift, ...before } = cuts('G54', ...lines, 'G1 Z-1 F100');
  expect(before).toEqual({ systems: ['G54'], ...expected });
  const { shift: _later, ...after } = cuts('G54', 'G1 Z-1 F100', ...lines);
  expect(after).toEqual({ systems: ['G54'], known: true });
});

it('records the first actual frame change with its source line', () => {
  expect(cuts('G54', 'G92 Z0').shift).toBeUndefined();
  expect(cuts('G54', 'G92 Z10', 'G92.1').shift).toEqual({ code: 'G92', line: 3 });
  expect(cuts('G43.1 Z8').shift).toEqual({ code: 'G43.1', line: 2 });
  expect(cuts('G92.1', 'G92.2', 'G92.3', 'G43.1 Z0', 'G49').shift).toBeUndefined();
});
