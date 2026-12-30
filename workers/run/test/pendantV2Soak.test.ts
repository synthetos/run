import { expect, it, vi } from 'vitest';
import type { Ledger } from '../src/pendantLedger.ts';
import { route } from '../src/routes.ts';
import { PendantRoom } from '../src/pendantRoom.ts';
import type { PendantNamespace } from '../src/pendantRoute.ts';
import { FakeState, joinPair, roomDeps, roomRequest } from './pendantHarness.ts';
import { harness, roomOf, upgrade, type Side } from './pendantRouteHarness.ts';

function shop(beforeFetch?: (name: string, request: Request) => Promise<void>) {
  const start = Math.floor(Date.now()/600000)*600000;
  let now = start;
  const states = new Map<string,FakeState>();
  const rooms: PendantNamespace = {
    idFromName: name => name,
    get(id) {
      const name = String(id);
      const state = states.get(name) ?? new FakeState();
      states.set(name,state);
      const object = new PendantRoom(state,{ PENDANT_ROOMS:rooms },roomDeps(()=>now));
      return { async fetch(request: Request) {
        if (beforeFetch) await beforeFetch(name, request);
        return object.fetch(request);
      } };
    },
  };
  function disconnect(room:string) {
    const key = 'v2:s:'+room;
    const pc = states.get(key)!.getWebSockets('pc')[0]!;
    const object = new PendantRoom(states.get(key)!,{ PENDANT_ROOMS:rooms },roomDeps(()=>now));
    return object.webSocketClose(pc,1000,'',true);
  }
  return { rooms, disconnect, states,
    at(offset:number) { now = start + offset * 1000; },
    seconds:()=>Math.floor(now/1000),
  };
}

it('re-adopts a live PC on join after a late probe, without extending its lease', async () => {
  const { hash } = await joinPair();
  vi.useFakeTimers();
  try {
    let probes = 0;
    const s = shop(async (name, request) => {
      if (new URL(request.url).pathname !== '/lease') return;
      probes++;
      if (name === 'v2:s:0' && probes <= 8) await new Promise(resolve => setTimeout(resolve, 1100));
    });
    async function open(room: number, side: Side = 'pc') {
      const headers = { 'x-account':'shop', 'x-room':String(room), 'x-pendant-token':hash };
      const stub = s.rooms.get(s.rooms.idFromName('v2:s:' + room));
      return (await stub.fetch(new Request('https://room.invalid/s/' + side, { headers }))).status;
    }
    const ledger = () => s.states.get('session-account:shop')!.stored.get('session-account') as Ledger;
    for (let i=0;i<8;i++) expect(await open(i)).toBe(200);
    const original = { ...ledger().rooms.find(r => r.room === '0')! };
    const ninth = open(8);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await ninth).toBe(200);
    expect(ledger().rooms.some(r => r.room === '0')).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    s.at(2);
    expect(await open(0,'phone')).toBe(200);
    expect(ledger().rooms).toHaveLength(9);
    expect(ledger().rooms).toContainEqual(original);
    expect(ledger().pc).toHaveLength(9);
    expect(ledger().phone).toHaveLength(1);
    expect(await open(9)).toBe(429);
    expect(probes).toBe(16);
    await s.disconnect('8');
    expect(ledger().rooms).toHaveLength(8);
    await s.disconnect('0');
    expect(ledger().rooms).toHaveLength(7);
    expect(await open(9)).toBe(200);
  } finally { vi.useRealTimers(); }
});

it('recovers leases after two silent deploys without evicting surviving sockets', async () => {
  const { rooms, states } = shop();
  const { hash } = await joinPair();
  async function open(i: number) {
    const request = roomRequest('pc', hash);
    request.headers.set('x-account', 'shop');
    request.headers.set('x-room', String(i));
    const stub = rooms.get(rooms.idFromName('v2:s:' + i));
    return (await stub.fetch(new Request('https://room.invalid/s/pc', request))).status;
  }
  // Each fetch constructs a fresh object from the persisted state and socket list.
  for (let i = 0; i < 8; i++) expect(await open(i)).toBe(200);
  expect(await open(8)).toBe(429);
  for (let i = 0; i < 8; i++) states.get('v2:s:' + i)!.sockets.length = 0;
  for (let i = 8; i < 16; i++) expect(await open(i)).toBe(200);
  expect(await open(16)).toBe(429);
  states.get('v2:s:11')!.sockets.length = 0;
  expect(await open(16)).toBe(200);
  expect(await open(17)).toBe(429);
  expect(states.get('v2:s:8')!.getWebSockets('pc')).toHaveLength(1);
});

it('four paired clients change rooms across 20 outages behind an exhausted address',async()=>{
  const s = shop();
  const h = await harness({ PENDANT:'v2', PENDANT_ROOMS:s.rooms, PENDANT_SUBJECT_KEY:Buffer.alloc(32,5).toString('base64url') });
  async function client(index:number) {
    const { hash,join } = await joinPair(index);
    const room = roomOf(hash);
    const dial = async (side: Side, cookie = h.cookie) => {
      const token = side==='pc'?hash:join;
      const request = upgrade(side,token,{cookie,'sec-websocket-protocol':'run-pendant.v2, '+token},
        '/api/pendant/s/'+room+'/'+side);
      return (await route(request,h.env,undefined,s.seconds)).status;
    };
    return { room,dial };
  }
  const other = await client(200);
  for (let i=0;i<=30;i++) expect(await other.dial('phone','')).toBe(i===30?429:403);
  let live:string[]=[];
  for (let cycle=0;cycle<=20;cycle++) {
    for (const room of live) await s.disconnect(room);
    const pairs = await Promise.all([1,2,3,4].map(i=>client(i+cycle*4)));
    for (let second=0;cycle>0 && second<15;second++) {
      s.at((cycle-1)*30+second);
      for (const pair of pairs) expect(await pair.dial('phone')).toBe(404);
    }
    if (cycle>0) s.at((cycle-1)*30+15);
    for (const pair of pairs) {
      expect(await pair.dial('pc')).toBe(200);
      expect(await pair.dial('phone')).toBe(200);
      // The route returns before the old phone socket has been removed.
      expect(await pair.dial('phone')).toBe(409);
    }
    live=pairs.map(p=>p.room);
  }
  const accounts=[...s.states.keys()].filter(k=>k.startsWith('session-account:'));
  expect(accounts).toHaveLength(1);
  const ledger=s.states.get(accounts[0]!)!.stored.get('session-account') as Record<string,unknown[]>;
  expect(ledger.pc).toHaveLength(84);
  expect(ledger.phone).toHaveLength(84);
  expect(ledger.rooms).toHaveLength(4);
  const counts = h.sql.prepare("SELECT SUM(count) AS n FROM login_rate WHERE bucket LIKE 'pendant:knock:%'").get();
  expect(counts?.n).toBe(1200 + 84);
},20000);
