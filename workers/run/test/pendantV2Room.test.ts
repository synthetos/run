import { expect, it } from 'vitest';
import { PendantRoom } from '../src/pendantRoom.ts';
import { FakeState, joinPair, roomDeps } from './pendantHarness.ts';
import { PAIRED_LIFETIME_MS } from '../src/pendantLimits.ts';

async function setup() {
  const state = new FakeState();
  const account = new FakeState();
  const { hash } = await joinPair();
  const clock = { now: 100 };
  const deps = roomDeps(() => clock.now);
  const ledger = new PendantRoom(account, {}, deps);
  const env = { PENDANT_ROOMS: { idFromName: (s: string) => s, get: () => ledger } };
  const create = () => new PendantRoom(state, env, deps);
  let room = create();
  const open = async (side: string, subject = 'a', kind = 's') => {
    const headers = { 'x-pendant-token': hash, 'x-account': subject, 'x-room': 'room' };
    return (await room.fetch(new Request('https://room.invalid/' + kind + '/' + side, { headers }))).status;
  };
  return { clock, state, open, get room() { return room; }, evict() { room = create(); } };
}

it('empty knocks store nothing, replacement ends old peers and ignores late closes', async () => {
  const h = await setup();
  expect(await h.open('phone')).toBe(404);
  expect(h.state.storageLog).toEqual([]);
  expect(await h.open('pc')).toBe(200);
  const pc = h.state.socket('pc')!;
  h.evict();
  expect(await h.open('phone','b')).toBe(403);
  expect(await h.open('pc','b')).toBe(403);
  expect(await h.open('phone')).toBe(200);
  const phone = h.state.socket('phone')!;
  expect(phone.sent).toEqual(['joined']);
  expect(pc.sent).toEqual(['peer-joined']);
  expect(await h.open('phone')).toBe(403);
  h.state.listClosing = true;
  expect(await h.open('pc')).toBe(200);
  expect(pc.closed).not.toBeNull();
  expect(phone.closed).not.toBeNull();
  h.evict();
  await h.room.webSocketClose(pc,1000,'',true);
  expect(await h.open('phone')).toBe(200);
});

it('expires standing sockets at 12 hours and forgets unused ownership after 30 days', async () => {
  const h = await setup();
  expect(await h.open('pc')).toBe(200);
  h.clock.now += PAIRED_LIFETIME_MS;
  await h.room.alarm();
  expect(h.state.socket('pc')!.closed).not.toBeNull();
  expect(await h.open('phone')).toBe(404);
  expect(await h.open('pc','b')).toBe(403);
  h.clock.now += 31 * 86400000;
  h.evict();
  await h.room.alarm();
  expect(h.state.stored.size).toBe(0);
  expect(await h.open('pc','b')).toBe(200);
});

it('clears the lease and retains the expiry alarm after both sockets disappear', async () => {
  const h = await setup();
  expect(await h.open('pc')).toBe(200);
  const pc = h.state.socket('pc')!;
  await h.room.webSocketMessage(pc, new ArrayBuffer(2049));
  expect(h.state.alarm).toBe(h.clock.now + 30 * 86400000);
  expect(await h.open('phone')).toBe(404);
});

it('pair rooms retain one-use and same-account checks with bare notices', async () => {
  const h = await setup();
  expect(await h.open('pc','a','p')).toBe(200);
  expect(await h.open('pc','a','p')).toBe(410);
  expect(await h.open('phone','b','p')).toBe(403);
  expect(await h.open('phone','a','p')).toBe(200);
  expect(h.state.socket('phone')!.sent).toEqual(['joined']);
});
