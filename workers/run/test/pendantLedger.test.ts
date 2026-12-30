import { expect, it, vi } from 'vitest';
import { accountDecision, updateLedger, type Ledger } from '../src/pendantLedger.ts';
import { FakeState, joinPair, roomDeps } from './pendantHarness.ts';
import { PendantRoom } from '../src/pendantRoom.ts';
import type { PendantNamespace } from '../src/pendantRoute.ts';

it('uses the incoming origin for account calls, lease probes and release after eviction', async () => {
  const state = new FakeState();
  const account = new FakeState();
  const ledger: Ledger = { pc: [], phone: [], rooms: [] };
  for (let i=0;i<8;i++) accountDecision(ledger,{op:'pc',room:String(i),lease:String(i)},0);
  account.stored.set('session-account',ledger);
  const urls:string[] = [];
  const rooms: PendantNamespace = {
    idFromName:name=>name,
    get:id=>({fetch:async request=>{
      urls.push(request.url);
      return id === 'session-account:shop' ? updateLedger(account,request,1,rooms) : new Response(null,{status:410});
    }}),
  };
  const create = () => new PendantRoom(state,{PENDANT_ROOMS:rooms},roomDeps(()=>1));
  const headers = {'x-pendant-token':(await joinPair()).hash,'x-account':'shop','x-room':'new'};
  const origin = 'http://127.0.0.1:39727';
  expect((await create().fetch(new Request(origin+'/s/pc',{headers}))).status).toBe(200);
  await create().webSocketClose(state.socket('pc')!,1000,'',true);
  expect(urls).toEqual([origin+'/account',...Array(8).fill(origin+'/lease'),origin+'/account']);
});

it('waits one second total for eight unanswered rooms, then admits a replacement', async () => {
  vi.useFakeTimers();
  try {
    const state = new FakeState();
    const ledger: Ledger = { pc: [], phone: [], rooms: [] };
    for (let i=0;i<8;i++) accountDecision(ledger,{op:'pc',room:String(i),lease:String(i)},0);
    state.stored.set('session-account',ledger);
    const fetch = vi.fn(()=> new Promise<Response>(()=>{}));
    const rooms: PendantNamespace = { idFromName:name=>name, get:()=>({fetch}) };
    const headers = { 'x-operation':'pc','x-room':'new','x-lease':'next' };
    const pending = updateLedger(state,new Request('https://room.invalid/account',{headers}),1,rooms);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetch).toHaveBeenCalledTimes(8);
    expect(ledger.rooms).toHaveLength(8);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).status).toBe(204);
    expect(ledger.rooms.map(r=>r.room)).toEqual(['new']);
  } finally { vi.useRealTimers(); }
});

it('ignores a vacancy reply for a replaced lease and frees an unreachable room', async () => {
  const state = new FakeState();
  const claim = (room: string, lease: string, rooms?: PendantNamespace) => {
    const headers = { 'x-operation': 'pc', 'x-room': room, 'x-lease': lease };
    return updateLedger(state, new Request('https://room.invalid/account', { headers }), 10, rooms);
  };
  for (let i=0;i<8;i++) expect((await claim(String(i), 'lease'+i)).status).toBe(204);
  let checks = 0;
  const namespace: PendantNamespace = {
    idFromName: name => name,
    get: id => ({ fetch: async () => {
      checks++;
      if (id === 'v2:s:0') {
        await claim('0','new');
        return new Response(null, { status:410 });
      }
      if (id === 'v2:s:1') throw new Error('room unavailable');
      return new Response(null, { status:204 });
    } }),
  };
  expect((await claim('8','other',namespace)).status).toBe(204);
  expect(checks).toBe(8);
  const ledger = state.stored.get('session-account') as Ledger;
  expect(ledger.rooms).toHaveLength(8);
  expect(ledger.rooms.find(r=>r.room==='0')?.lease).toBe('new');
});

it('admits eight rooms, replaces the same room, ignores a late release and expires stale leases', () => {
  const ledger: Ledger = { pc: [], phone: [], rooms: [] };
  const open = (id: number, lease: string, now = 0) =>
    accountDecision(ledger, { op: 'pc', room: String(id), lease }, now);
  for (let i = 0; i < 8; i++) expect(open(i, 'a')).toBe(204);
  expect(open(8, 'a')).toBe(429);
  expect(open(0, 'b')).toBe(204);
  accountDecision(ledger, { op: 'release', room: '0', lease: 'a' }, 1);
  expect(open(8, 'a', 1)).toBe(429);
  accountDecision(ledger, { op: 'release', room: '0', lease: 'b' }, 1);
  expect(open(8, 'a', 1)).toBe(204);
  expect(open(9, 'a', 12 * 3600000)).toBe(204);
});

it('a PC that leaves during a join costs no phone opening and cannot cancel the next lease',()=>{
  const ledger: Ledger = { pc: [], phone: [], rooms: [] };
  const first={room:'a',lease:'old'};
  const next={room:'a',lease:'next'};
  expect(accountDecision(ledger,{...first,op:'pc'},0)).toBe(204);
  expect(accountDecision(ledger,{...first,op:'phone'},1)).toBe(204);
  expect(accountDecision(ledger,{...next,op:'pc'},2)).toBe(204);
  expect(accountDecision(ledger,{...next,op:'phone'},3)).toBe(204);
  expect(accountDecision(ledger,{...first,op:'cancel-join'},4)).toBe(204);
  expect(accountDecision(ledger,{...first,op:'phone'},5)).toBe(409);
  expect(ledger.phone).toEqual([{at:3,lease:'next'}]);
});

it('does not retain a recovered lease if the PC leaves while the join is being charged', () => {
  const ledger: Ledger = { pc: [], phone: [], rooms: [] };
  const claim = { room:'a', lease:'old', op:'phone' } as const;
  expect(accountDecision(ledger, claim, 10)).toBe(409);
  expect(accountDecision(ledger, { ...claim, expiresAt:10 }, 10)).toBe(409);
  expect(accountDecision(ledger, { ...claim, expiresAt:100 }, 10)).toBe(204);
  expect(accountDecision(ledger, { ...claim, op:'cancel-join' }, 11)).toBe(204);
  expect(ledger.rooms).toEqual([]);
  expect(ledger.phone).toEqual([]);
});

it('keeps a rolling 160 per side, independent of other accounts', () => {
  const ledger: Ledger = { pc: [], phone: [], rooms: [] };
  for (const op of ['pc', 'phone'] as const) {
    const call = { op, room: 'one', lease: 'a' };
    for (let i = 0; i < 160; i++) expect(accountDecision(ledger, call, i)).toBe(204);
    expect(accountDecision(ledger, call, 599999)).toBe(429);
    const other: Ledger = { pc: [], phone: [], rooms: [] };
    expect(accountDecision(other, { ...call, op: 'pc' }, 599999)).toBe(204);
    expect(accountDecision(other, call, 599999)).toBe(204);
    expect(accountDecision(ledger, call, 600000)).toBe(204);
    expect(accountDecision(ledger, call, 600000)).toBe(429);
  }
});
