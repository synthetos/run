/** Which first tool change C42 can be asked for (H74). Everything not certain is null: Run stops there. */
import { expect, it } from 'vitest';
import { TINYG_EN } from '@synthetos/protocol';
import { firstToolSteps, type FirstTool, type SentLine } from '../src/index.ts';
import { complete } from '../src/sanitize/stages.ts';
import { run } from './sanitizeHelpers.ts';

function firstTool(...file: string[]): FirstTool | null {
  const result = run([...file, 'M30'].join('\n'), TINYG_EN);
  expect(result.report.blocked).toBe(false);
  return complete(firstToolSteps(result.lines));
}

it.each<[string, string[], FirstTool]>([
  ['on the first line', ['T1 M6', 'G1 X5 F600'], { index: 0, tool: 1 }],
  ['after modes, a comment and a speed', ['(part)', 'G21 G90', 'G54 S12000', 'M6T3', 'M3'], { index: 2, tool: 3 }],
  ['after outputs turned off', ['M5', 'M9', 'T2 M6'], { index: 2, tool: 2 }],
  ['the first of two', ['T1 M6', 'G1 X5 F600', 'T2 M6'], { index: 0, tool: 1 }],
])('a first tool change %s can be confirmed', (_, file, found) => {
  expect(firstTool(...file)).toEqual(found);
});

it.each<[string, string[]]>([
  ['the T number is missing on the M6 line', ['M6', 'G1 X5 F600']],
  ['the T number is on an earlier line', ['T1', 'M6', 'G1 X5 F600']],
  ['T0, no tool', ['T0 M6']],
  ['a move before it', ['G0 X1', 'T1 M6']],
  ['a move on its line', ['T1 M6 G0 X1']],
  ['M3 before it', ['M3 S12000', 'T1 M6']],
  ['M3 and M5 before it', ['M3 S12000', 'M5', 'T1 M6']],
  ['M4 on its line', ['T1 M6 M4 S800']],
  ['M7 before it', ['M7', 'T1 M6']],
  ['M8 before it', ['M8', 'T1 M6']],
  ['a program stop before it', ['M0', 'T1 M6']],
  ['no tool change at all', ['G21 G90']],
])('not when: %s', (_, file) => {
  expect(firstTool(...file)).toBeNull();
});

/** The notes of the G-code list at the tool changes. */
const notes = (...file: string[]) =>
  run([...file, 'M30'].join('\n'), TINYG_EN).report.entries.filter((e) => e.rule === 'tool-change-stop').map((e) => [e.line, e.severity, e.message]);

it('the note at a first change that Start can confirm says so; every later one says Run stops', () => {
  expect(notes('(part)', 'G21 G90', 'T1 M6', 'G1 X5 F600', 'T2 M6', 'T1 M6')).toEqual([
    [3, 'info', 'Tool change (T1): Run stops here, unless you confirm this bit at Start.'],
    [5, 'info', 'Tool change (T2): Run stops here for a manual tool change.'],
    [6, 'info', 'Tool change (T1): Run stops here for a manual tool change.'],
  ]);
});

it.each([
  ['a move before it', ['G0 X1', 'T1 M6'], ' (T1)'],
  ['the spindle on before it', ['M3 S12000', 'T1 M6'], ' (T1)'],
  ['no tool number on its line', ['M6'], ''],
])('the note says Run stops when Start cannot confirm the bit: %s', (_, file, tool) => {
  expect(notes(...file).map((n) => n[2])).toEqual([`Tool change${tool}: Run stops here for a manual tool change.`]);
});

it('the note goes to the change that is sent, not to a blocked one before it', () => {
  expect(notes('T2 M6 F-1', 'T1 M6', 'G1 X5 F600')).toEqual([
    [1, 'info', 'Tool change (T2): Run stops here for a manual tool change.'],
    [2, 'info', 'Tool change (T1): Run stops here, unless you confirm this bit at Start.'],
  ]);
});

it('a line that cannot be read ends the search', () => {
  const [line] = run('T1 M6\nM30', TINYG_EN).lines as readonly SentLine[];
  expect(complete(firstToolSteps([{ ...line!, body: 'T1 M6 ?' }]))).toBeNull();
});

it('the search pauses once per 64 lines, and not at all in a short file', () => {
  const pauses = (before: number): number =>
    [...firstToolSteps(run([...Array<string>(before).fill('G21'), 'T1 M6', 'M30'].join('\n'), TINYG_EN).lines)].length;
  expect([pauses(0), pauses(62), pauses(63), pauses(127)]).toEqual([0, 0, 1, 2]);
  expect(firstTool(...Array<string>(127).fill('G21'), 'T1 M6')).toEqual({ index: 127, tool: 1 });
});
