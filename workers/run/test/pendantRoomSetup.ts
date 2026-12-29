/** A pendant room on fake state with a settable clock, opened and paired the normal way. */
import { expect } from 'vitest';
import { PendantRoom } from '../src/pendantRoom.ts';
import { FakeSocket, FakeState, joinPair, roomDeps, roomRequest } from './pendantHarness.ts';

export const T0 = 1_800_000_000_000;

export async function setup() {
  const state = new FakeState();
  const clock = { now: T0 };
  const room = new PendantRoom(state, {}, roomDeps(() => clock.now));
  const pair = await joinPair();
  return { state, clock, room, ...pair };
}

export async function paired() {
  const s = await setup();
  expect((await s.room.fetch(roomRequest('pc', s.hash))).status).toBe(200);
  expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(200);
  return { ...s, pc: s.state.socket('pc') as FakeSocket, phone: s.state.socket('phone') as FakeSocket };
}
