import { expect, it } from 'vitest';
import { TINYG_EN } from '@synthetos/protocol';
import { sanitizeSteps, sanitizeJob } from '../src/index.ts';
import { linearSteps } from '../src/sanitize/geometry.ts';
import { MOTION, START } from './sanitizeHelpers.ts';

it('keeps both disabled-axis findings in a block over 64 words', () => {
  const input = 'G1 X1 X2 ' + 'M9 '.repeat(61) + 'F600';
  const motion = { ...MOTION, linear: { X: 0, Y: 1, Z: 1 } } as const;
  const { report } = sanitizeJob(input, TINYG_EN, { motion, start: START });
  expect(report.entries.filter(e => e.rule === 'axis-mode')).toHaveLength(2);
  expect(report.entries).toHaveLength(63);
});

function drain<T>(steps: Generator<void, T>) {
  let checkpoints = 0;
  for (;;) {
    const step = steps.next();
    if (step.done) return { result: step.value, checkpoints };
    checkpoints++;
  }
}

it('checkpoints inside one large split before writing any output bodies', () => {
  const { result, checkpoints } = drain(linearSteps([
    { axis: 'X', start: 0, delta: 1000, scale: 1, mmPerUnit: 1, decimals: 4, written: '1000' },
  ], true, { feedMmPerMin: 3, totalSeconds: 40000, motion: MOTION }));
  expect(result.kind).toBe('ok');
  if (result.kind !== 'ok') throw Error(result.detail);
  expect(result.segments.length).toBeGreaterThan(8000);
  expect(checkpoints).toBeGreaterThanOrEqual(result.segments.length);
});

it('returns identical flags, findings and numbered groups after interruptions', () => {
  const input = 'G21 G90 G17\nG1 X100 F6\nG2 X0 Y0 I-50 J0 F60\nM2';
  const options = { motion: MOTION, start: START };
  const { result, checkpoints } = drain(sanitizeSteps(input, TINYG_EN, options));
  expect(result.report.splits).toHaveLength(2);
  expect(checkpoints).toBeGreaterThan(500);
  expect(result).toStrictEqual(sanitizeJob(input, TINYG_EN, options));
});

it.each([
  ['long comment', 'G1 X1 F50 (' + 'x'.repeat(100_000) + '!)', 'realtime-in-comment'],
  ['embedded spaces', 'G1 X' + ' '.repeat(100_000) + '1 F50', 'too-long'],
  ['many parameters', 'G1 ' + 'X1 '.repeat(6000), 'modal-conflict'],
  ['very long number', 'G1 X' + '0'.repeat(100_000) + '1 F50', 'too-long'],
  ['control byte at end', '(' + 'x'.repeat(100_000) + ')\x01', 'control-byte'],
] as const)('returns to the caller inside one physical line with %s', (_, input, rule) => {
  const { result, checkpoints } = drain(sanitizeSteps(input, TINYG_EN, { motion: MOTION, start: START }));
  expect(checkpoints).toBeGreaterThan(40);
  expect(result.report.entries.some(entry => entry.rule === rule)).toBe(true);
});

it('checkpoints between collecting repeated commands and reporting every modal conflict', () => {
  const count = 8192;
  const text = 'G1 '.repeat(count);
  const { result, checkpoints } = drain(sanitizeSteps(text, TINYG_EN, { motion: MOTION, start: START }));
  expect(result.report.entries.filter(e => e.rule === 'modal-conflict')).toHaveLength(count - 1);
  // Repeated commands must not collapse to one diagnostic or bypass the summary scan.
  expect(checkpoints).toBeGreaterThan(count + 4 * (count / 256));
});
