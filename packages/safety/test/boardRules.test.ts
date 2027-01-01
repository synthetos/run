import { TINYG_EN, type Dialect, type DialectJobGcode } from '@synthetos/protocol';
import { expect, it } from 'vitest';
import { JobModel } from '../src/sanitize/analyze.ts';
import { resetProgram } from '../src/sanitize/analyze/outputs.ts';
import { blocks, run, START, MOTION } from './sanitizeHelpers.ts';

function board(overrides: Partial<DialectJobGcode>): Dialect {
  const { gcode } = TINYG_EN;
  if (!gcode.job) throw new Error('Missing job data');
  return { ...TINYG_EN, gcode: { ...gcode, job: { ...gcode.job, ...overrides } } };
}

it('takes the manual stop rule from the job data even with the same board id', () => {
  expect(blocks(run('T2 M6', board({ manualToolChange: false })))).toContain('m6-without-c14');
});

it('allows machine absolute G53 under G91 only when the table says so', () => {
  const line = 'G91 G53 G0 Z1';
  expect(blocks(run(line, TINYG_EN))).toContain('modal-conflict');
  expect(blocks(run(line, board({ g53UnderG91: 'machine' })))).toEqual([]);
});

it.each([true, false])('resets the tool offset only if the board does (%s)', toolOffsetEndsWithProgram => {
  const d = board({ toolOffsetEndsWithProgram });
  const job = d.gcode.job;
  if (!job) throw new Error('Missing job data');
  const ctx = new JobModel(d, job, { motion: MOTION, start: { ...START, toolOffset: { Z: 4 } } });
  resetProgram(ctx);
  expect(ctx.totalOffset('Z')).toBe(toolOffsetEndsWithProgram ? 0 : 4);
});

it('uses the selected controller name in a repair', () => {
  const { entries } = run('$H', board({ controllerName: 'Test board' })).report;
  expect(entries[0]?.message).toContain('a Test board post-processor');
});
