/**
 * A room id is used once and belongs to one join hash (red-team review of 1a, F4): the Worker opens a room only when
 * its id is the one derived from the join hash, and an ended room leaves a tombstone so its id never opens again.
 */
import { describe, expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { PendantRoom } from '../src/pendantRoom.ts';
import { CLOSE } from '../src/pendantProtocol.ts';
import { joinPair, ROOM, roomDeps, roomRequest } from './pendantHarness.ts';
import { paired, setup } from './pendantRoomSetup.ts';
import { harness, PAIR_ROOM, roomOf, upgrade } from './pendantRouteHarness.ts';

const rows = (h: Awaited<ReturnType<typeof harness>>) => h.sql.prepare('SELECT * FROM login_rate').all();

describe('the Worker binds the room id to the join hash', () => {
  it('opens the PC side only for the room derived from its hash', async () => {
    const h = await harness();
    expect((await route(upgrade('pc', h.hash, { cookie: h.cookie }), h.env)).status).toBe(200);
    expect(h.forwarded.map((f) => f.name)).toEqual([PAIR_ROOM]);
  });

  it('refuses a PC with its own hash on someone else\'s room id: knowing the id is not enough to occupy it', async () => {
    const h = await harness();
    const squatter = await joinPair(9);
    const res = await route(upgrade('pc', squatter.hash, { cookie: h.cookie }), h.env);
    expect([res.status, await res.json()]).toEqual([403, { error: 'room_mismatch' }]);
    expect(h.forwarded).toEqual([]);
    expect(rows(h)).toEqual([]);
    // Its own room is fine.
    const own = await route(upgrade('pc', squatter.hash, { cookie: h.cookie }, `/api/pendant/${roomOf(squatter.hash)}/pc`), h.env);
    expect(own.status).toBe(200);
  });

  it('refuses a phone whose join value does not belong to the room, before any room or count is touched', async () => {
    const h = await harness();
    const other = await joinPair(9);
    const res = await route(upgrade('phone', other.join), h.env);
    expect(res.status).toBe(403);
    expect(await res.text()).toBe('');
    expect(h.forwarded).toEqual([]);
    expect(rows(h)).toEqual([]);
    expect(ROOM).not.toBe(PAIR_ROOM);
  });
});

describe('an ended room leaves a tombstone', () => {
  it.each([
    ['the phone leaving', async (s: Awaited<ReturnType<typeof paired>>) => s.room.webSocketClose(s.phone, 1000, '', true)],
    ['a protocol fault', async (s: Awaited<ReturnType<typeof paired>>) => s.room.webSocketMessage(s.pc, 'text')],
    ['the paired lifetime', async (s: Awaited<ReturnType<typeof paired>>) => {
      s.clock.now += 13 * 3_600_000;
      await s.room.alarm();
    }],
  ])('after %s, the same room id never opens again (410), even on a fresh instance', async (_name, end) => {
    const s = await paired();
    await end(s);
    expect(s.state.storageLog.filter((c) => c === 'put ended')).toHaveLength(1);
    expect((await s.room.fetch(roomRequest('pc', s.hash))).status).toBe(410);
    const woken = new PendantRoom(s.state, {}, roomDeps(() => s.clock.now));
    expect((await woken.fetch(roomRequest('pc', s.hash))).status).toBe(410);
    // The phone's refusal is the bare 403 every phone refusal gets (F9).
    expect((await woken.fetch(roomRequest('phone', s.hash))).status).toBe(403);
  });

  it('an unjoined room that expired never opens again either', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    await s.room.alarm();
    expect(s.state.socket('pc')?.closed?.code).toBe(CLOSE.expired);
    expect((await s.room.fetch(roomRequest('pc', s.hash))).status).toBe(410);
  });

  it('is written once, however many times the end is asked for', async () => {
    const s = await paired();
    await s.room.webSocketError(s.phone, new Error('reset'));
    await s.room.webSocketClose(s.phone, 1006, '', false);
    await s.room.webSocketClose(s.pc, 1000, '', true);
    expect(s.state.storageLog.filter((c) => c === 'put ended')).toHaveLength(1);
  });

  it('a room that never ended has no tombstone and stores nothing but its alarm', async () => {
    const s = await paired();
    expect(s.state.storageLog.every((c) => c.startsWith('setAlarm'))).toBe(true);
  });
});
