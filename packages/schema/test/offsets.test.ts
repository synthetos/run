import { expect, it } from 'vitest';
import { offsetAddsUp, reportedOffsets } from '../src/index.ts';

it('the total offset counts only while it is the sum of its parts, on every axis', () => {
  const saved = { x: 3, y: 11, z: -5 };
  const g92 = { x: 2, y: 0, z: 0 };
  expect(offsetAddsUp({ x: 5, y: 11, z: -5 }, [saved, g92], false)).toBe(true);
  expect(offsetAddsUp({ x: 5.004, y: 11, z: -5 }, [saved, g92], false)).toBe(true);
  for (const wrong of [{ x: 3, y: 11, z: -5 }, { x: 5, y: 11.006, z: -5 }, { x: 5, y: 11, z: 0 }]) expect(offsetAddsUp(wrong, [saved, g92], false)).toBe(false);
  // In inches the rounding is wider, and no wider than that.
  expect(offsetAddsUp({ x: 5.025, y: 11, z: -5 }, [saved, g92], true)).toBe(true);
  expect(offsetAddsUp({ x: 5.025, y: 11, z: -5 }, [saved, g92], false)).toBe(false);
  expect(offsetAddsUp({ x: 5.035, y: 11, z: -5 }, [saved, g92], true)).toBe(false);
});

it('uses only finite numbers on the six offset axes, including rotary axes without a jog control', () => {
  expect(reportedOffsets({ x: 0, y: 0, z: 0, a: '1', b: NaN, c: 2, metadata: 9 }))
    .toEqual({ axes: { x: 0, y: 0, z: 0, c: 2 }, active: true });
  expect(reportedOffsets({ x: 0, y: 0, z: 0, metadata: 9 })?.active).toBe(false);
  for (const value of [undefined, null, [], 'bad']) expect(reportedOffsets(value)).toBeNull();
});
