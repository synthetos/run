import { expect, it } from 'vitest';
import { boardPins } from '../src/index.ts';
import { V8 } from './fixtures.ts';

it.each([
  ['J1.1', 'ground', 0], ['J1.2', 'motor-supply', 30], ['J6.2', 'logic-supply', 3.3],
  ['J6.3', 'output', 3.3], ['J7.3', 'input', 3.3],
] as const)('keeps the rating and verification source on %s', (ref, role, maxV) => {
  const pin = boardPins(V8).find(p => p.ref === ref);
  const source = maxV === 3.3 ? V8.ratings?.find(r => r.id === 'logicLevel') : V8.connectors?.find(c => c.id === pin?.connector);
  expect(pin).toMatchObject({ role, maxV, tolerant5v: false, verified: 'schematic', src: source?.src });
});

it('uses conservative defaults for a variant without supply or logic ratings', () => {
  const pins = boardPins({ ...V8, id: 'unrated', ratings: [] });
  expect(pins.map(p => p.ref)).toEqual(boardPins(V8).map(p => p.ref));
  expect(pins.find(p => p.ref === 'J1.2')).toMatchObject({ maxV: 0, verified: 'schematic' });
  expect(pins.find(p => p.ref === 'J7.3')).toMatchObject({ maxV: 3.3, verified: 'unverified', tolerant5v: false });
});
