/** Which lines a board's rules refuse, and what the model makes of the accepted ones (SAFETY §4.7 steps 6 to 8). */
import { TINYG_440, TINYG_EN, type Dialect } from '@synthetos/protocol';
import { expect, it } from 'vitest';
import type { MotionModel, StartState } from '../src/index.ts';
import { blocks, MOTION, run, START } from './sanitizeHelpers.ts';

const ARC = 'G2 X2 I1 F200';

interface Accepted {
  readonly label: string;
  readonly file: string;
  readonly board?: Dialect;
  readonly start?: StartState;
}

const { motion: _, ...unknownMotion } = START;

const ACCEPTED: readonly Accepted[] = [
  { label: 'a cutting move in machine coordinates', file: 'G53 G1 X1 F100' },
  { label: 'G92 while an arc is the move in force', file: `${ARC}\nG92 X0` },
  { label: 'G28 while an arc is the move in force', file: `${ARC}\nG28 X1` },
  { label: 'a tool length while an arc is the move in force', file: `${ARC}\nG43.1 Z1` },
  { label: 'G92 with no move in force', file: 'G80\nG92 X0' },
  { label: 'G28 with no move in force', file: 'G80\nG28 X1' },
  { label: 'G92 before the move in force is known', file: 'G92 X0', start: unknownMotion },
  { label: 'G28 before the move in force is known', file: 'G28 X1', start: unknownMotion },
  { label: 'a move word beside a G28 without axis words', file: 'G0 G28' },
  { label: 'G92 before any feed while an arc is the move in force', file: 'G92 X0', start: { ...START, motion: 'G2' } },
  { label: 'an XY arc after G17 ends G18', file: `G18\nG17\n${ARC}`, board: TINYG_440 },
  { label: 'three queued commands with a move', file: 'T1 M3 S1000 G1 X1 F100', board: TINYG_440 },
];

it.each(ACCEPTED)('accepts $label', ({ file, board = TINYG_EN, start = START }) => {
  expect(run(file, board, { start, c22: true }).report.entries.filter((e) => e.severity === 'block')).toEqual([]);
});

it.each<[string, string, string, Dialect]>([
  ['R with J', 'G2 X1 Y1 R1 J1 F200', 'modal-conflict', TINYG_EN],
  ['R with K', 'G2 X1 Y1 R1 K1 F200', 'modal-conflict', TINYG_EN],
  ['J on a straight move', 'G1 X1 J1 F200', 'modal-conflict', TINYG_EN],
  ['K on a straight move', 'G1 X1 K1 F200', 'modal-conflict', TINYG_EN],
  ['an offset for a system below G54', 'G10 L2 P0 X1', 'bad-parameter', TINYG_EN],
  ['a fourth queued command that is a T word', 'T1 M3 M8 S1000', 'e088-queued-per-line', TINYG_440],
  ['an axis word after the program end cancelled the move in force', 'G0 X1\nM30\nX2', 'modal-conflict', TINYG_440],
])('refuses %s', (_label, file, rule, board) => {
  expect(blocks(run(file, board, { c22: true }))).toEqual([rule]);
});

it.each([
  ['an XY circle named by J alone', 'G2 J1 F200', 2 * Math.PI],
  ['a YZ circle named by K alone', 'G19\nG2 K1 F200', 2 * Math.PI],
  ['an arc whose centre counts from its start again after G91.1', 'G0 X10\nG90.1\nG91.1\nG2 X12 I1 F200', Math.PI],
])('models %s', (_label, file, length) => {
  const result = run(file, TINYG_EN);
  expect(blocks(result)).toEqual([]);
  expect(result.lines.at(-1)?.motion?.plannerLength).toBeCloseTo(length, 6);
});

it('gives no travel bound for a turning axis, also while an inhibited axis adds its own', () => {
  const motion: MotionModel = { ...MOTION, linear: { ...MOTION.linear, X: 2 } };
  const bounds = run('G1 Y1 F200\nG1 A10', TINYG_EN, { motion }).lines.map((l) => l.motion?.boundMm);
  expect(bounds[0]).toBeGreaterThan(1);
  expect(bounds[1]).toBeNull();
});

it('a tool change keeps the direction of a spindle started with M4', () => {
  const { lines, report } = run('M4 S1000\nT2 M6\nM4\nG1 X1 F100', TINYG_EN);
  expect(lines[1]?.toolChange).toMatchObject({ tool: 2, spindle: 'ccw', speed: 1000, restartsSpindle: true });
  expect(report.endState.spindle).toBe('ccw');
});

it('a spindle start after the next move does not count as the restart after a tool change', () => {
  const { lines } = run('M3 S1000\nT2 M6\nG1 X1 F100\nM3\nM30', TINYG_EN);
  expect(lines[1]?.toolChange?.restartsSpindle).toBe(false);
});
