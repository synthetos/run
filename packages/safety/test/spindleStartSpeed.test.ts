import { expect, it } from 'vitest';
import { spindleStartSpeed } from '../src/index.ts';

it('uses TinyG words for the C32 summary of sanitised lines', () => {
  expect(spindleStartSpeed('S16000M3')).toBe(16000);
  expect(spindleStartSpeed('m04s1 2 000')).toBe(12000);
  expect(spindleStartSpeed('M3.0')).toBeNull();
  expect(spindleStartSpeed('M30')).toBeUndefined();
  expect(spindleStartSpeed('M?')).toBeUndefined();
  expect(spindleStartSpeed('G1X3')).toBeUndefined();
});
