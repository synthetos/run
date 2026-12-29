/**
 * The room under overlapping events (Codex review of 1a, item 3). The fake runs the room's own async steps in a fixed
 * order, so each overlap is deterministic: it shows what the code does when the runtime interleaves events at the
 * room's awaits, not that the runtime interleaves them this way. Invariants checked throughout: at most one admitted
 * pair, no socket left open without its peer, one cleanup, nothing delivered after the end.
 */
import { describe, expect, it } from 'vitest';
import { PendantRoom } from '../src/pendantRoom.ts';
import { CLOSE } from '../src/pendantProtocol.ts';
import { bytes, FakeSocket, FakeState, joinPair, roomDeps, roomRequest } from './pendantHarness.ts';
import { paired, setup } from './pendantRoomSetup.ts';

/** Sockets the room left open: once the room ends, there must be none. */
const open = (state: FakeState): FakeSocket[] => state.sockets.filter((s) => s.ws.closed === null).map((s) => s.ws);
const deletes = (state: FakeState): number => state.storageLog.filter((c) => c === 'deleteAlarm').length;

describe('overlapping admission', () => {
  it('two phones joining at once with the right value: exactly one is admitted', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    const statuses = (await Promise.all([s.room.fetch(roomRequest('phone', s.hash)), s.room.fetch(roomRequest('phone', s.hash))])).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 403]);
    expect(s.state.sockets.filter((x) => x.tags.includes('phone'))).toHaveLength(1);
    expect(s.state.socket('pc')?.notices().sort()).toEqual(['join-refused', 'peer-joined']);
  });

  it('a right and a wrong phone at once: only the right one is admitted', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    const wrong = await joinPair(9);
    const [right, other] = await Promise.all([s.room.fetch(roomRequest('phone', s.hash)), s.room.fetch(roomRequest('phone', wrong.hash))]);
    expect([right?.status, other?.status]).toEqual([200, 403]);
    expect(s.state.sockets.filter((x) => x.tags.includes('phone'))).toHaveLength(1);
  });

  // A join awaits nothing before it admits, so an event cannot land between its checks and its admission: a close
  // that arrives with a join sees the phone admitted, and ends the room for both. Nothing is left open.
  it('the PC closing just as a phone joins: the phone is admitted, then closed with the room; nothing is left open', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    const pc = s.state.socket('pc') as FakeSocket;
    const joining = s.room.fetch(roomRequest('phone', s.hash));
    await s.room.webSocketClose(pc, 1000, 'bye', true);
    expect((await joining).status).toBe(200);
    expect(s.state.socket('phone')?.closed?.code).toBe(CLOSE.peerLeft);
    expect(open(s.state)).toEqual([]);
    expect(s.state.alarm).toBeNull();
  });

  it('the room ending (text frame) just as a phone joins: nothing is left open', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    const joining = s.room.fetch(roomRequest('phone', s.hash));
    await s.room.webSocketMessage(s.state.socket('pc') as FakeSocket, 'text');
    expect((await joining).status).toBe(200);
    expect(open(s.state)).toEqual([]);
    expect(s.state.alarm).toBeNull();
  });
});

describe('overlapping termination', () => {
  it('both sides closing at once: both closed, one cleanup', async () => {
    const s = await paired();
    const before = deletes(s.state);
    await Promise.all([s.room.webSocketClose(s.pc, 1000, 'bye', true), s.room.webSocketClose(s.phone, 1001, 'away', true)]);
    expect(open(s.state)).toEqual([]);
    expect(deletes(s.state) - before).toBe(1);
    // The PC's close is answered; the phone was closed by the room first and keeps that code (its own late close
    // is answered too, which a closed socket ignores).
    expect([s.pc.closed?.code, s.phone.closed?.code]).toEqual([1000, CLOSE.peerLeft]);
  });

  it('cleanup asked for twice (an error, then the close for the same socket): one cleanup, the peer closed once', async () => {
    const s = await paired();
    const before = deletes(s.state);
    await s.room.webSocketError(s.phone, new Error('reset'));
    await s.room.webSocketClose(s.phone, 1006, '', false);
    expect(s.pc.closed?.code).toBe(CLOSE.peerLeft);
    expect(s.pc.closeCalls).toBe(1);
    expect(deletes(s.state) - before).toBe(1);
  });

  it('the alarm firing after the room already ended does nothing', async () => {
    const s = await paired();
    await s.room.webSocketClose(s.phone, 1000, '', true);
    const log = s.state.storageLog.length;
    await s.room.alarm();
    expect(s.state.storageLog.length).toBe(log);
  });
});

describe('after the end, while the runtime still lists the closing sockets', () => {
  async function endedButListed() {
    const s = await paired();
    s.state.listClosing = true;
    await s.room.webSocketMessage(s.pc, bytes(4096));
    expect(s.phone.closed?.code).toBe(CLOSE.tooLarge);
    return { ...s, sentPc: s.pc.sent.length, sentPhone: s.phone.sent.length };
  }

  it('a frame from a closing socket is not delivered, and no notice is sent', async () => {
    const s = await endedButListed();
    await s.room.webSocketMessage(s.phone, bytes(8));
    await s.room.webSocketMessage(s.pc, bytes(8));
    expect([s.pc.sent.length, s.phone.sent.length]).toEqual([s.sentPc, s.sentPhone]);
  });

  it('a new phone cannot join the ended room', async () => {
    const s = await endedButListed();
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(403);
  });

  it('an unjoined room ended by a text frame cannot be joined while its PC is still closing', async () => {
    const s = await setup();
    s.state.listClosing = true;
    await s.room.fetch(roomRequest('pc', s.hash));
    await s.room.webSocketMessage(s.state.socket('pc') as FakeSocket, 'text');
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(403);
    expect(s.state.sockets).toHaveLength(1);
  });

  it('a PC cannot reopen the room while the old PC is still closing', async () => {
    const s = await endedButListed();
    expect((await s.room.fetch(roomRequest('pc', s.hash))).status).toBe(410);
  });

  it('without the tombstone, the ended marks alone still refuse a join and a reopen (two guards)', async () => {
    const s = await endedButListed();
    s.state.stored.clear();
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(403);
    expect((await s.room.fetch(roomRequest('pc', s.hash))).status).toBe(409);
    expect(s.state.sockets).toHaveLength(2);
  });
});

describe('a late event for a socket the room already ended (red-team F5)', () => {
  /** A live PC room with a stale phone socket from an earlier room still listed. */
  async function withStale() {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    const stale = new FakeSocket();
    s.state.acceptWebSocket(stale, ['phone']);
    stale.serializeAttachment({ ended: true });
    return { ...s, pc: s.state.socket('pc') as FakeSocket, stale, log: s.state.storageLog.length };
  }

  it('its close is answered and does nothing to the room', async () => {
    const s = await withStale();
    await s.room.webSocketClose(s.stale, 1000, 'late', true);
    expect(s.stale.closed).toEqual({ code: 1000, reason: 'late' });
    expect(s.pc.closed).toBeNull();
    expect(s.state.storageLog.length).toBe(s.log);
  });

  it('its error does nothing to the room', async () => {
    const s = await withStale();
    await s.room.webSocketError(s.stale, new Error('late'));
    expect(s.pc.closed).toBeNull();
    expect(s.state.storageLog.length).toBe(s.log);
  });

  it('a PC cannot open while any socket of any side is still listed', async () => {
    const s = await setup();
    const lingering = new FakeSocket();
    s.state.acceptWebSocket(lingering, ['phone']);
    lingering.serializeAttachment({ ended: true });
    expect((await s.room.fetch(roomRequest('pc', s.hash))).status).toBe(409);
    expect(s.state.sockets).toHaveLength(1);
  });
});

describe('waking from hibernation with an event pending', () => {
  it('a close delivered to a fresh instance ends the room on both sides, one cleanup', async () => {
    const s = await paired();
    const before = deletes(s.state);
    const woken = new PendantRoom(s.state, {}, roomDeps(() => s.clock.now));
    await woken.webSocketClose(s.phone, 1001, 'away', true);
    expect(s.pc.closed?.code).toBe(CLOSE.peerLeft);
    expect(open(s.state)).toEqual([]);
    expect(deletes(s.state) - before).toBe(1);
  });

  it('a fresh instance knows an ended room is over from the sockets alone (nothing relayed, nothing joined)', async () => {
    const s = await paired();
    s.state.listClosing = true;
    await s.room.webSocketClose(s.phone, 1000, '', true);
    const woken = new PendantRoom(s.state, {}, roomDeps(() => s.clock.now));
    const sent = s.pc.sent.length;
    await woken.webSocketMessage(s.phone, bytes(8));
    expect(s.pc.sent.length).toBe(sent);
    expect((await woken.fetch(roomRequest('phone', s.hash))).status).toBe(403);
  });
});
