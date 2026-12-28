import { expect, it } from 'vitest';
import { TINYG_EN, TINYG_440 } from '@synthetos/protocol';
import { physicalLines } from '../src/sanitize/stages.ts';
import { sanitizeSteps, sanitizeJob } from '../src/index.ts';
import { linearSteps } from '../src/sanitize/geometry.ts';
import { MOTION, START } from './sanitizeHelpers.ts';

it('keeps checkpoints distinct from empty physical lines and source numbers', () => {
  const long = ';' + 'x'.repeat(8192);
  expect([...physicalLines(long + '\r\n\nA\n\rB\r')]).toEqual([undefined, undefined, long, '', 'A', 'B']);
  expect([...physicalLines(['', 'A\rB', 'C\n'])]).toEqual(['', 'A', 'B', 'C']);
  const job = sanitizeJob(long + '\r\nG38.2 Z-1', TINYG_EN, { motion: MOTION, start: START });
  expect(job.report.entries).toContainEqual(expect.objectContaining({ line: 2, rule: 'probe' }));
});

it.each([4095, 4096, 8191])('detects control bytes at offset %s', offset => {
  const job = sanitizeJob('X'.repeat(offset) + '\x18Z', TINYG_EN, { motion: MOTION, start: START });
  expect(job.report.entries[0]?.rule).toBe('control-byte');
});

it('counts repeated TG commands above 64 for E088', () => {
  const job = sanitizeJob('M9 '.repeat(65), TINYG_440, { motion: MOTION, start: START });
  expect(job.report.entries.map(e => e.rule)).toContain('e088-queued-per-line');
});

it('checks the next line again after the last segment rejects a whole group', () => {
  const board = { ...TINYG_EN, limits: { ...TINYG_EN.limits, maxLineBytes: 11 } };
  // N2 G1 X1.5 fits. N3 G1 X3.0000 does not. The following oversized line becomes N2.
  const job = sanitizeJob('F60\nG1 X3.0000\nG1 X3.1000\nG1 X3.2', board, { motion: MOTION, start: START });
  expect(job.report.entries.filter(e => e.severity === 'block').map(e => [e.line, e.rule]))
    .toEqual([[2, 'split-impossible'], [3, 'too-long']]);
  expect(job.lines.map(l => l.text)).toEqual(['N1 F60', 'N2 G1 X3.2']);
});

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
