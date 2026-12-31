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

it('a line that cannot be read ends the search', () => {
  const [line] = run('T1 M6\nM30', TINYG_EN).lines as readonly SentLine[];
  expect(complete(firstToolSteps([{ ...line!, body: 'T1 M6 ?' }]))).toBeNull();
});
