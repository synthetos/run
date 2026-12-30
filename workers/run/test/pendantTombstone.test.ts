/**
 * A room id is used once and belongs to one join hash (red-team reviews of 1a, F4 and R1): the Worker opens a room
 * only when its id is the one derived from the join hash, and the PC's opening marks the id used so it never opens
 * again, however the room ends.
 */
import { describe, expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { PendantRoom } from '../src/pendantRoom.ts';
import { CLOSE } from '../src/pendantProtocol.ts';
import { joinPair, ROOM, roomDeps, roomRequest } from './pendantHarness.ts';
import { FakeSocket } from './pendantSocket.ts';
import { paired, setup } from './pendantRoomSetup.ts';
import { pairingHarness as harness, PAIR_ROOM, roomOf } from './pendantRouteHarness.ts';

const rows = (h: Awaited<ReturnType<typeof harness>>) => h.sql.prepare('SELECT * FROM login_rate').all();

describe('the Worker binds the room id to the join hash', () => {
  it('opens the PC side only for the room derived from its hash', async () => {
    const h = await harness();
    expect((await route(h.open('pc', h.hash, { cookie: h.cookie }), h.env)).status).toBe(200);
    expect(h.forwarded.map((f) => f.name)).toEqual(['v2:p:'+PAIR_ROOM]);
  });

  it('refuses a PC with its own hash on someone else\'s room id: knowing the id is not enough to occupy it', async () => {
    const h = await harness();
    const squatter = await joinPair(9);
    const res = await route(h.open('pc', squatter.hash, { cookie: h.cookie }), h.env);
    expect([res.status, await res.text()]).toEqual([403, '']);
    expect(h.forwarded).toEqual([]);
    expect(rows(h)).toHaveLength(1); // v2 charges the address before admission.
    // Its own room is fine.
    const own = await route(h.open('pc', squatter.hash, { cookie: h.cookie }, `/api/pendant/p/${roomOf(squatter.hash)}/pc`), h.env);
    expect(own.status).toBe(200);
  });

  it('refuses a phone whose join value does not belong to the room, before reaching the room', async () => {
    const h = await harness();
    const other = await joinPair(9);
    const res = await route(h.open('phone', other.join), h.env);
    expect(res.status).toBe(403);
    expect(await res.text()).toBe('');
    expect(h.forwarded).toEqual([]);
    expect(rows(h)).toHaveLength(1); // v2 charges the address before admission.
    expect(ROOM).not.toBe(PAIR_ROOM);
  });
});

describe('a room id opens once: the PC opening marks it used', () => {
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
    expect(s.state.storageLog.filter((c) => c.startsWith('put'))).toEqual(['put used']);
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

  it('holds when the runtime drops every socket with no handler run (a deploy or reset; red-team R1)', async () => {
    const s = await paired();
    s.state.sockets.splice(0); // gone, and no webSocketClose or webSocketError is delivered
    s.clock.now += 13 * 3_600_000;
    const woken = new PendantRoom(s.state, {}, roomDeps(() => s.clock.now));
    await woken.alarm();
    expect((await woken.fetch(roomRequest('pc', s.hash))).status).toBe(410);
    expect(s.state.sockets).toHaveLength(0);
    expect((await woken.fetch(roomRequest('phone', s.hash))).status).toBe(403);
    expect(s.state.sockets).toHaveLength(0);
  });

  it('holds when an unjoined room is dropped the same way', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    s.state.sockets.splice(0);
    const woken = new PendantRoom(s.state, {}, roomDeps(() => s.clock.now));
    expect((await woken.fetch(roomRequest('pc', s.hash))).status).toBe(410);
  });
});

describe('the used mark in storage', () => {
  it('is written once, by the PC opening, before its socket is accepted; ending writes nothing more', async () => {
    const s = await setup();
    const put = s.state.storage.put;
    const listedAtPut: number[] = [];
    s.state.storage.put = (key, value) => {
      listedAtPut.push(s.state.sockets.length);
      return put(key, value);
    };
    await s.room.fetch(roomRequest('pc', s.hash));
    expect(listedAtPut).toEqual([0]);
    await s.room.fetch(roomRequest('phone', s.hash));
    const phone = s.state.socket('phone') as FakeSocket;
    await s.room.webSocketError(phone, new Error('reset'));
    await s.room.webSocketClose(phone, 1006, '', false);
    expect(s.state.storageLog.filter((c) => c.startsWith('put'))).toEqual(['put used']);
  });

  it('when the used write fails, the accepted PC socket is closed and no phone can join (red-team T2)', async () => {
    const s = await setup();
    s.state.storage.put = () => Promise.reject(new Error('storage unavailable'));
    await expect(s.room.fetch(roomRequest('pc', s.hash))).rejects.toThrow('storage unavailable');
    const pc = s.state.socket('pc') as FakeSocket;
    expect(pc.closed).not.toBeNull();
    expect(pc.deserializeAttachment()).toEqual({ ended: true });
    expect(s.state.alarm).toBeNull();
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(403);
    expect(s.state.sockets.filter((x) => x.tags.includes('phone'))).toHaveLength(0);
  });

  it('a phone joining stores nothing and reads nothing', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    const get = s.state.storage.get;
    let reads = 0;
    s.state.storage.get = (key) => {
      reads += 1;
      return get(key);
    };
    const before = s.state.storageLog.filter((c) => c.startsWith('put')).length;
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(200);
    expect((await s.room.fetch(roomRequest('phone', (await joinPair(9)).hash))).status).toBe(403);
    expect(reads).toBe(0);
    expect(s.state.storageLog.filter((c) => c.startsWith('put'))).toHaveLength(before);
  });
});
