import { expect, it } from 'vitest';
import { PRODUCTION_ORIGIN } from './authHarness.ts';
import { route } from '../src/routes.ts';
import { PendantRoom } from '../src/pendantRoom.ts';
import { FakeState, roomDeps } from './pendantHarness.ts';
import type { PendantNamespace } from '../src/pendantRoute.ts';
import { harness, PAIR_ROOM, upgrade, type Side } from './pendantRouteHarness.ts';

async function setup() {
  const h = await harness({ PENDANT:'v2', PENDANT_SUBJECT_KEY:Buffer.alloc(32,5).toString('base64url') });
  const ask = (side: Side, kind = 's', cookie = h.cookie) => {
    const token = side === 'pc' ? h.hash : h.join;
    return upgrade(side, token, { cookie, 'sec-websocket-protocol':'run-pendant.v2, '+token },
      '/api/pendant/'+kind+'/'+PAIR_ROOM+'/'+side);
  };
  return { ...h, ask };
}

it.each(['production', 'development', undefined])('both v2 rooms stay dark in %s even with bindings and a key', async environment => {
  const h = await setup();
  const { RUN_ENV: _stage, ...base } = h.env;
  const env = environment ? { ...base, RUN_ENV: environment } : base;
  for (const kind of ['p', 's']) {
    for (const side of ['pc', 'phone'] as const) {
      const upgrade = h.ask(side, kind);
      const url = new URL(upgrade.url);
      const request = new Request(PRODUCTION_ORIGIN + url.pathname, upgrade);
      request.headers.set('origin', PRODUCTION_ORIGIN);
      expect((await route(request, env)).status).toBe(404);
    }
  }
  expect(h.forwarded).toHaveLength(0);
  expect(h.sql.prepare('SELECT * FROM login_rate').all()).toEqual([]);
});

it('requires same-origin sessions on the browser branch and strips external headers', async () => {
  const h = await setup();
  for (const side of ['pc','phone'] as const) {
    const native = h.ask(side);
    native.headers.delete('origin');
    expect((await route(native,h.env)).status).toBe(side==='pc'?403:401);
    expect((await route(h.ask(side,'s',''),h.env)).status).toBe(403);
    const old = h.ask(side);
    old.headers.set('sec-websocket-protocol','run-pendant.v1, '+h.hash);
    expect((await route(old,h.env)).status).toBe(403);
    const valid = h.ask(side);
    valid.headers.set('x-account','forged');
    valid.headers.set('authorization','Bearer unused');
    if (side==='pc') {
      expect((await route(valid,h.env)).status).toBe(403);
      valid.headers.delete('authorization');
    }
    expect((await route(valid,{...h.env,PENDANT_SUBJECT_KEY:''})).status).toBe(404);
    expect((await route(valid,h.env)).status).toBe(200);
    const inner = h.forwarded.at(-1)!.request;
    expect(inner.headers.get('x-pendant-token')).toBe(h.hash);
    expect(inner.headers.get('x-account')).toMatch(/^[a-f0-9]{64}$/);
    expect(inner.headers.has('authorization')).toBe(false);
    expect(inner.headers.has('cookie')).toBe(false);
    expect(new URL(inner.url).pathname).toBe('/s/'+side);
  }
  expect(h.forwarded).toHaveLength(2);
  expect(h.forwarded[0]!.request.headers.get('x-account')).toBe(h.forwarded[1]!.request.headers.get('x-account'));
});

it('a saturated address cannot refuse an admitted session but pairing uses existing buckets',async()=>{
  const h = await setup();
  for(let i=0;i<31;i++){
    const res=await route(h.ask('phone','s',''),h.env);
    expect(res.status).toBe(i===30?429:403);
  }
  expect((await route(h.ask('phone'),h.env)).status).toBe(200);
  expect((await route(h.ask('phone','p'),h.env)).status).toBe(429);
  for(let i=0;i<11;i++){
    expect((await route(h.ask('pc','p'),h.env)).status).toBe(i===10?429:200);
  }
  expect((await route(h.ask('pc'),h.env)).status).toBe(200);
});

it('routes authenticated browser upgrades through a room and ledger after a spent knock',async()=>{
  const h = await setup();
  const objects = new Map<string, FakeState>();
  const namespace: PendantNamespace = {
    idFromName: name => name,
    get(id) {
      const name = String(id);
      const state = objects.get(name) ?? new FakeState();
      objects.set(name,state);
      return new PendantRoom(state,{ PENDANT_ROOMS: namespace },roomDeps(Date.now));
    },
  };
  const env = { ...h.env, PENDANT_ROOMS: namespace };
  const open = async (side: Side) => (await route(h.ask(side),env)).status;
  expect(await open('phone')).toBe(404);
  h.sql.prepare("UPDATE login_rate SET count=4000 WHERE bucket LIKE 'pendant:knock:%'").run();
  expect(await open('phone')).toBe(429);
  expect(await open('pc')).toBe(200);
  expect(await open('phone')).toBe(200);
  expect(await open('phone')).toBe(409);
  expect(objects.size).toBe(2);
  expect(objects.get('v2:s:'+PAIR_ROOM)?.socket('pc')?.sent).toEqual(['peer-joined']);
});

it('only missing PCs charge the knock bucket; spent knocks do not block a live room',async()=>{
  const h=await setup();
  let live=false;
  const env={...h.env,PENDANT_ROOMS:{idFromName:(name:string)=>name,get:()=>({
    fetch:async()=>new Response(null,{status:live?200:404}),
  })}};
  const join=async()=> (await route(h.ask('phone'),env)).status;
  expect(await join()).toBe(404);
  expect(h.sql.prepare("UPDATE login_rate SET count=3999 WHERE bucket LIKE 'pendant:knock:%'").run().changes).toBe(1);
  expect(await join()).toBe(404);
  expect(await join()).toBe(429);
  live=true;
  expect(await join()).toBe(200);
});
