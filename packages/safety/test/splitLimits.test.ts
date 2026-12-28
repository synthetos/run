import { expect, it } from 'vitest';
import { MAX_SEGMENTS, MIN_SEGMENT_MM, SPLIT_BUDGET, splitLinear } from '../src/sanitize/geometry.ts';
import { MOTION } from './sanitizeHelpers.ts';

it('keeps the shared split limits and refuses a move too long for the segment cap', () => {
  expect([MAX_SEGMENTS, MIN_SEGMENT_MM, SPLIT_BUDGET]).toEqual([10_000, 0.01, 0.999]);
  const budget = MOTION.ceilingSeconds * SPLIT_BUDGET;
  const travel = (delta: number, seconds: number) => splitLinear([
    { axis: 'X', start: 0, delta, written: String(delta), scale: 1, mmPerUnit: 1, decimals: 4 },
  ], true, 600, seconds, MOTION);

  expect(travel(MIN_SEGMENT_MM * 2, 2 * budget)).toMatchObject({ kind: 'ok', segments: [{}, {}] });
  expect(travel(MIN_SEGMENT_MM * 2, 2 * budget + 0.001).kind).toBe('impossible');
  expect(travel(MIN_SEGMENT_MM * 2 - 0.0001, 2 * budget).kind).toBe('impossible');
  expect(travel(200, (MAX_SEGMENTS + 1) * budget).kind).toBe('impossible');
});
