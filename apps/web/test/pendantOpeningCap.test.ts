import { expect, it } from 'vitest';
import { RoomOpenings } from '../src/cloud/pendantV2/roomOpenings.ts';

it('standing and session rooms share one sliding window per pairing', () => {
  const pair = new RoomOpenings();
  for (let i = 0; i < 30; i++) {
    expect(pair.reserve(i % 2 ? 'standing' : 'session', i * 100)).toBe(0);
  }
  expect(pair.reserve('session', 3000)).toBe(597000);
  expect(new RoomOpenings().reserve('standing', 3000)).toBe(0);
  expect(pair.reserve('standing', 599999)).toBe(1);
  expect(pair.reserve('session', 600000)).toBe(0);
  expect(pair.reserve('standing', 600000)).toBe(100);
});
