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
  const open = async (side: string, subject = 'a', kind = 's', phone?:string) => {
    const headers = new Headers({ 'x-pendant-token': hash, 'x-account': subject, 'x-room': 'room' });
    if (phone!==undefined) headers.set('x-phone',phone);
    return (await room.fetch(new Request('https://room.invalid/' + kind + '/' + side, { headers }))).status;
  };
  return { clock, state, open, get room() { return room; }, evict() { room = create(); } };
}

it('reads every subject hash character even on a mismatch at the first one', async()=>{
  const h=await setup();
  const hash='a'.repeat(64);
  expect(await h.open('pc',hash)).toBe(200);
  const reads=new Set<number>();
  const owner=h.state.stored.get('v2-owner') as object;
  // Instrument the stored operand to observe the comparison without a timing assertion.
  const account={length:hash.length,charCodeAt(index:number){
    reads.add(index);
    return hash.charCodeAt(index);
  }};
  h.state.stored.set('v2-owner',{...owner,account});
  expect(await h.open('phone','b'+hash.slice(1))).toBe(403);
  expect(reads.size).toBe(64);
});

it('ignores a previous subject version until the PC rebinds the room',async()=>{
  const h=await setup();
  h.state.stored.set('v2-owner',{account:'a',room:'room',pair:false});
  expect(await h.open('phone','b')).toBe(404);
  expect(await h.open('pc','b')).toBe(200);
  expect(await h.open('phone','a')).toBe(403);
  expect(await h.open('phone','b')).toBe(200);
});

it('reserves the room during acceptance and recovers occupancy from hibernating sockets',async()=>{
  const h=await setup();
  const probe=async()=> (await h.room.fetch(new Request('https://room.invalid/lease'))).status;
  expect(await probe()).toBe(410);
  const opening=h.open('pc');
  expect(await h.open('phone')).toBe(409);
  expect(await h.open('pc')).toBe(409);
  expect(await probe()).toBe(204);
  expect(await opening).toBe(200);
  h.evict();
  expect(await probe()).toBe(204);
  h.state.sockets.length=0;
  h.evict();
  expect(await probe()).toBe(410);
});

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
  expect(await h.open('phone')).toBe(409);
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

it('keeps a pairing tombstone after close, then expires it even after eviction', async () => {
  const h = await setup();
  expect(await h.open('pc','a','p')).toBe(200);
  await h.room.webSocketClose(h.state.socket('pc')!,1000,'',true);
  expect(h.state.alarm).toBe(h.clock.now + 30 * 86400000);
  h.evict();
  expect(await h.open('pc','a','p')).toBe(410);
  h.clock.now += 30 * 86400000;
  await h.room.alarm();
  expect(h.state.stored.size).toBe(0);
});

it('refuses malformed internal phone metadata without consuming the join',async()=>{
  const h=await setup();
  expect(await h.open('pc')).toBe(200);
  const phone={sid:'sid',clientId:'run-pendant-ios'};
  const bad=[null,{}, {...phone,sid:''},{...phone,sid:1},{...phone,clientId:'run'},{...phone,role:'pc'}];
  for (const header of ['', '%', '{', ...bad.map(value=>encodeURIComponent(JSON.stringify(value)))]) {
    expect(await h.open('phone','a','s',header)).toBe(403);
  }
  expect(h.state.socket('phone')).toBeUndefined();
  expect(await h.open('phone','a','s',encodeURIComponent(JSON.stringify(phone)))).toBe(200);
});

it('pair rooms retain one-use and same-account checks with bare notices', async () => {
  const h = await setup();
  expect(await h.open('phone','a','p')).toBe(404);
  expect(await h.open('pc','a','p')).toBe(200);
  expect(await h.open('pc','a','p')).toBe(410);
  expect(await h.open('phone','b','p')).toBe(403);
  expect(await h.open('phone','a','p')).toBe(200);
  expect(h.state.socket('phone')!.sent).toEqual(['joined']);
});
