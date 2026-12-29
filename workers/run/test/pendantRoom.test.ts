import { describe, expect, it } from 'vitest';
import { PendantRoom } from '../src/pendantRoom.ts';
import { CLOSE } from '../src/pendantProtocol.ts';
import { JOIN_WINDOW_MS, MAX_FRAME_BYTES, MAX_PHONE_JOINS, PAIRED_LIFETIME_MS } from '../src/pendantLimits.ts';
import { bytes, FAKE_PING_PAIR, FakeSocket, joinPair, roomDeps, roomRequest } from './pendantHarness.ts';
import { paired, setup, T0 } from './pendantRoomSetup.ts';

describe('opening a room', () => {
  it('the PC opens it: one hibernatable socket tagged pc, the join deadline set as an alarm', async () => {
    const s = await setup();
    const res = await s.room.fetch(roomRequest('pc', s.hash));
    expect(res.headers.get('x-fake-upgrade')).toBe('1');
    expect(res.headers.get('sec-websocket-protocol')).toBe('run-pendant.v1');
    expect(s.state.sockets.map((x) => x.tags)).toEqual([['pc']]);
    expect(s.state.alarm).toBe(T0 + JOIN_WINDOW_MS);
    expect(JOIN_WINDOW_MS).toBe(120_000);
  });

  it('answers a client "ping" with "pong" through the runtime, so link timing never wakes the room', async () => {
    const s = await setup();
    expect(s.state.autoResponse).toBe(FAKE_PING_PAIR);
  });

  it('a second PC socket for the same room is refused: the id is used (410)', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    expect((await s.room.fetch(roomRequest('pc', s.hash))).status).toBe(410);
    expect(s.state.sockets).toHaveLength(1);
  });

  it('two PC openings at once open one room', async () => {
    const s = await setup();
    const statuses = await Promise.all([s.room.fetch(roomRequest('pc', s.hash)), s.room.fetch(roomRequest('pc', s.hash))]);
    expect(statuses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(s.state.sockets).toHaveLength(1);
  });

  it('a phone cannot open a room: with no PC there is nothing to join', async () => {
    const s = await setup();
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(403);
    expect(s.state.sockets).toHaveLength(0);
  });

  it('answers 404 for any other internal path', async () => {
    const s = await setup();
    expect((await s.room.fetch(roomRequest('tablet', s.hash))).status).toBe(404);
    expect((await s.room.fetch(new Request('https://staging.run.synthetos.com/pc'))).status).toBe(400);
  });
});

describe('joining', () => {
  it('the right join value admits the phone once; the PC is told, the join deadline gives way to the paired lifetime', async () => {
    const s = await paired();
    expect(s.state.sockets.map((x) => x.tags)).toEqual([['pc'], ['phone']]);
    expect(s.pc.notices()).toEqual(['peer-joined']);
    expect(s.state.alarm).toBe(T0 + PAIRED_LIFETIME_MS);
  });

  it('each side learns when its peer connected, on the relay clock, so it can show connection age', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    s.clock.now = T0 + 5000;
    await s.room.fetch(roomRequest('phone', s.hash));
    expect(s.state.socket('pc')?.noticeBodies()).toEqual([{ relay: 'peer-joined', at: T0 + 5000, peerSince: T0 + 5000 }]);
    expect(s.state.socket('phone')?.noticeBodies()).toEqual([{ relay: 'joined', at: T0 + 5000, peerSince: T0 }]);
  });

  it('a wrong join value is refused and the PC is told', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    const wrong = await joinPair(9);
    expect((await s.room.fetch(roomRequest('phone', wrong.hash))).status).toBe(403);
    expect(s.state.sockets).toHaveLength(1);
    expect(s.state.socket('pc')?.notices()).toEqual(['join-refused']);
    // The right phone can still join after a refused attempt.
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(200);
  });

  it('a second phone is refused, even with the right join value, and the PC is told', async () => {
    // The one place the join rule lives: one phone per room for now.
    expect(MAX_PHONE_JOINS).toBe(1);
    const s = await paired();
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(403);
    expect(s.state.getWebSockets('phone')).toHaveLength(1);
    expect(s.pc.notices()).toEqual(['peer-joined', 'join-refused']);
  });

  it('after the 120 s window a join is refused even before the alarm runs', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    s.clock.now = T0 + JOIN_WINDOW_MS;
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(403);
    expect(s.state.getWebSockets('phone')).toHaveLength(0);
  });

  it('the alarm closes an unjoined room', async () => {
    const lonely = await setup();
    await lonely.room.fetch(roomRequest('pc', lonely.hash));
    await lonely.room.alarm();
    expect(lonely.state.socket('pc')?.closed?.code).toBe(CLOSE.expired);
  });
});

describe('the paired lifetime', () => {
  it(`a paired room lives at most ${PAIRED_LIFETIME_MS / 3_600_000} h from the join: the join re-arms the alarm for it`, async () => {
    expect(PAIRED_LIFETIME_MS).toBe(12 * 3_600_000);
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    s.clock.now = T0 + 5_000;
    await s.room.fetch(roomRequest('phone', s.hash));
    expect(s.state.alarm).toBe(T0 + 5_000 + PAIRED_LIFETIME_MS);
  });

  it('an alarm before the end of the lifetime leaves the pair open and re-arms for the end', async () => {
    const s = await paired();
    s.clock.now = T0 + PAIRED_LIFETIME_MS - 1;
    await s.room.alarm();
    expect(s.pc.closed).toBeNull();
    expect(s.phone.closed).toBeNull();
    expect(s.state.alarm).toBe(T0 + PAIRED_LIFETIME_MS);
  });

  it('at the end of the lifetime the alarm closes both sides', async () => {
    const s = await paired();
    s.clock.now = T0 + PAIRED_LIFETIME_MS;
    await s.room.alarm();
    expect(s.pc.closed?.code).toBe(CLOSE.lifetime);
    expect(s.phone.closed?.code).toBe(CLOSE.lifetime);
    expect(s.state.alarm).toBeNull();
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(403);
  });
});

describe('relaying', () => {
  it('passes binary frames both ways unchanged, the same bytes, unread', async () => {
    const s = await paired();
    const up = bytes(MAX_FRAME_BYTES, 3);
    const down = bytes(1, 4);
    await s.room.webSocketMessage(s.phone, up);
    await s.room.webSocketMessage(s.pc, down);
    expect(s.pc.sent.at(-1)).toBe(up);
    expect(s.phone.frames()).toEqual([down]);
    expect(s.phone.frames()[0]).toBe(down);
  });

  it('keeps no queue: a frame for an absent peer is dropped, the sender is told, and a later phone never gets it', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    const pc = s.state.socket('pc') as FakeSocket;
    await s.room.webSocketMessage(pc, bytes(10));
    expect(pc.notices()).toEqual(['peer-absent']);
    await s.room.fetch(roomRequest('phone', s.hash));
    expect(s.state.socket('phone')?.frames()).toEqual([]);
  });

  it('a peer whose socket fails to send counts as absent', async () => {
    const s = await paired();
    s.phone.throwOnSend = true;
    await s.room.webSocketMessage(s.pc, bytes(10));
    expect(s.pc.notices()).toEqual(['peer-joined', 'peer-absent']);
  });

  it('a frame over 2 KB ends the room on both sides', async () => {
    const s = await paired();
    await s.room.webSocketMessage(s.phone, bytes(MAX_FRAME_BYTES + 1));
    expect(s.pc.frames()).toEqual([]);
    expect(s.pc.closed?.code).toBe(CLOSE.tooLarge);
    expect(s.phone.closed?.code).toBe(CLOSE.tooLarge);
  });

  it('a text frame from a client ends the room on both sides (only the relay sends text)', async () => {
    const s = await paired();
    await s.room.webSocketMessage(s.pc, '{"relay":"peer-joined"}');
    expect(s.phone.notices()).toEqual(['joined']);
    expect(s.pc.closed?.code).toBe(CLOSE.textFrame);
    expect(s.phone.closed?.code).toBe(CLOSE.textFrame);
  });

  it('a frame from a socket the room does not know is ignored', async () => {
    const s = await paired();
    await s.room.webSocketMessage(new FakeSocket(), bytes(4));
    expect(s.phone.frames()).toEqual([]);
    expect(s.pc.notices()).toEqual(['peer-joined']);
  });
});

describe('leaving', () => {
  it.each(['pc', 'phone'] as const)('when the %s leaves, the room closes both sides and clears its alarm', async (side) => {
    const s = await paired();
    const leaving = side === 'pc' ? s.pc : s.phone;
    const staying = side === 'pc' ? s.phone : s.pc;
    await s.room.webSocketClose(leaving, 1000, 'bye', true);
    expect(leaving.closed).toEqual({ code: 1000, reason: 'bye' });
    expect(staying.closed?.code).toBe(CLOSE.peerLeft);
    expect(s.state.alarm).toBeNull();
    // Nothing can join or reopen through the closed room's phone slot.
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(403);
  });

  it('a PC that leaves before any phone joined ends the room', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    const pc = s.state.socket('pc') as FakeSocket;
    await s.room.webSocketClose(pc, 1006, '', false);
    expect(pc.closed).toEqual({ code: undefined, reason: undefined });
    expect(s.state.alarm).toBeNull();
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(403);
  });

  it('a socket error ends the room like a close', async () => {
    const s = await paired();
    await s.room.webSocketError(s.phone, new Error('reset'));
    expect(s.pc.closed?.code).toBe(CLOSE.peerLeft);
  });
});

describe('hibernation', () => {
  it('a fresh instance on the same state (after eviction) knows the room from its sockets alone', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    const woken = new PendantRoom(s.state, {}, roomDeps(() => s.clock.now));
    expect((await woken.fetch(roomRequest('phone', s.hash))).status).toBe(200);
    expect(s.state.socket('phone')?.noticeBodies()[0]?.['peerSince']).toBe(T0);
    const again = new PendantRoom(s.state, {}, roomDeps(() => s.clock.now));
    expect((await again.fetch(roomRequest('phone', s.hash))).status).toBe(403);
    const phone = s.state.socket('phone') as FakeSocket;
    await again.webSocketMessage(phone, bytes(8));
    expect(s.state.socket('pc')?.sent.at(-1)).toEqual(bytes(8));
  });
});
