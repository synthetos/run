import { expect, it } from 'vitest';
import { RoomOpenings } from '../src/cloud/pendantV2/roomOpenings.ts';

it('standing and session rooms share one sliding window per pairing', () => {
  const pair = new RoomOpenings();
  for (let i = 0; i < 30; i++) {
    expect(pair.reserve(i * 100)).toBe(0);
  }
  expect(pair.reserve(3000)).toBe(597000);
  expect(new RoomOpenings().reserve(3000)).toBe(0);
  expect(pair.reserve(599999)).toBe(1);
  expect(pair.reserve(600000)).toBe(0);
  expect(pair.reserve(600000)).toBe(100);
});
