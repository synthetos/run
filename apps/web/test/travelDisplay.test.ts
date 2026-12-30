import { expect, it } from 'vitest';
import { snap, view } from './jobFixtures.ts';
import { displayLimit } from '../src/workspace/run/travelDisplay.ts';

it('uses the connected mm read only when it explains the inch limit without changing the finding', () => {
  const past = { axis: 'X', unit: 'mm', reach: 170, limit: 150.012 } as const;
  const reading = (xtm: number, unit = 0) => ({
    ...view(snap({ values: { unit: { value: unit, status: 0 }, x: { value: { tm: 5.906 }, status: 0 } } })),
    readout: { phase: { kind: 'recorded' as const, hash: 'hash' }, settingsUnit: 1, settings: { xtm }, dialectId: 'tinyg-en' },
  });
  expect(displayLimit(past, reading(150))).toBe(150);
  expect(displayLimit(past, reading(151))).toBe(150.012);
  expect(displayLimit(past, reading(150, 1))).toBe(150.012);
  expect(displayLimit({ ...past, limit: 152 }, reading(150))).toBe(152);
  expect(displayLimit(past, { ...reading(150), readout: { ...reading(150).readout, settingsUnit: 0 } })).toBe(150.012);
  expect(displayLimit(past, null)).toBe(150.012);
  expect(past.limit).toBe(150.012);
});
