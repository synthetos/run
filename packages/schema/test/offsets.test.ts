import { expect, it } from 'vitest';
import { reportedOffsets } from '../src/index.ts';

it('uses only finite numbers on the six offset axes, including rotary axes without a jog control', () => {
  expect(reportedOffsets({ x: 0, y: 0, z: 0, a: '1', b: NaN, c: 2, metadata: 9 }))
    .toEqual({ axes: { x: 0, y: 0, z: 0, c: 2 }, active: true });
  expect(reportedOffsets({ x: 0, y: 0, z: 0, metadata: 9 })?.active).toBe(false);
  for (const value of [undefined, null, [], 'bad']) expect(reportedOffsets(value)).toBeNull();
});
