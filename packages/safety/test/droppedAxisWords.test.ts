/**
 * Axis words beside a code that does not use them. The board carries out the code and skips the move without a word,
 * so the file is refused. Which codes do that is board data (`dropsAxisWords`).
 *
 * 450.07 to 450.09 (TinyG firmware/tinyg/gcode_parser.c at tag 450.09; `_execute_gcode_block` is the same in all three):
 * one line has one `next_action` (:47), and only NEXT_ACTION_DEFAULT moves (:731).
 * G4 sets it at :359 and dwells at :691. G28.1 (:714), G30.1 (:716), G92.1, G92.2 and G92.3 (:727-729) take no target.
 */
import { DIALECTS, TINYG_440, TINYG_EN } from '@synthetos/protocol';
import { expect, it } from 'vitest';
import { blocks, run } from './sanitizeHelpers.ts';

const messages = (file: string, board = TINYG_EN) => run(file, board).report.entries.filter((e) => e.severity === 'block')
  .map(({ line, rule, message }) => ({ line, rule, message }));

it.each(['G4', 'G28.1', 'G30.1', 'G92.1', 'G92.2', 'G92.3'])('X beside %s is refused, on its line', (code) => {
  const words = code === 'G4' ? 'G4 P1' : code;
  const refused = [{ line: 2, rule: 'modal-conflict', message: `X is beside ${code}. The board would skip the move. Put ${code} on its own line.` }];
  expect(messages(`G1 X10 F600\nG1 X50 ${words}\nX20`)).toEqual(refused);
  expect(messages(`G1 X10 F600\n${words} X50\nX20`)).toEqual(refused);
  expect(messages(`G1 X10 F600\n${words}\nX50`)).toEqual([]);
});

it.each([
  ['Y5 Z1', 'Y and Z are'],
  ['Z1 X5 Y2', 'Z, X and Y are'],
  ['A90', 'A is'],
  ['B90', 'B is'],
  ['C90', 'C is'],
])('names every axis: %s', (axes, named) => {
  expect(messages(`G0 ${axes} G4 P1`)[0]?.message).toBe(`${named} beside G4. The board would skip the move. Put G4 on its own line.`);
});

it.each(['G0 G4 P1', 'G28 X1', 'G30 X1', 'G28', 'G92 X0', 'G10 L2 P1 X1', 'G53 G0 X1', 'G43.1 Z1', 'G43.1 Z1 G4 P1', 'G0 X1 M0', 'G0 X1 G55'])(
  '%s stays: nothing in it is skipped', (line) => {
    expect(blocks(run(line, TINYG_EN))).toEqual([]);
  },
);

it('a line that is refused for another reason already gets one sentence, or names an axis once', () => {
  expect(messages('G53 G0 X1 G4 P1').map((m) => m.message)).toEqual([expect.stringContaining('G53 cannot share a line with G4')]);
  expect(messages('G0 X1 X2 G4 P1').map((m) => m.message)).toContain('X is beside G4. The board would skip the move. Put G4 on its own line.');
});

it('takes the codes from the board data', () => {
  const { job } = TINYG_EN.gcode;
  if (!job) throw new Error('Missing job data');
  const board = { ...TINYG_EN, gcode: { ...TINYG_EN.gcode, job: { ...job, dropsAxisWords: ['G92.1'] } } };
  expect(messages('G1 X50 F600 G4 P1', board)).toEqual([]);
  expect(messages('G1 X50 F600 G92.1', board)).toHaveLength(1);
  // 440.21 was not looked at: nothing changes there.
  expect(messages('G1 X50 F600 G4 P1', TINYG_440)).toEqual([]);
});

it('every listed code is one a job may contain', () => {
  for (const { gcode } of DIALECTS) expect(gcode.job?.codes ?? []).toEqual(expect.arrayContaining([...(gcode.job?.dropsAxisWords ?? [])]));
});
