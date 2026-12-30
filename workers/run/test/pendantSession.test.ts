import { expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { STAGING_ORIGIN, PRODUCTION_ORIGIN } from './authHarness.ts';
import { harness } from './pendantRouteHarness.ts';

it('only opts eligible staging PCs into v2, independently of v1', async () => {
  const h = await harness();
  const v2 = {...h.env, PENDANT:'v2'};
  const {PENDANT_ROOMS:_rooms, ...missing} = v2;
  async function read(cookie:string, env:typeof h.env, host=STAGING_ORIGIN) {
    const r = await route(new Request(host+'/api/session',{headers:{cookie}}),env);
    return r.json() as Promise<{pendant?:true; pendantV2?:true}>;
  }
  const allowed = await read(h.cookie,v2);
  expect(allowed.pendantV2).toBe(true);
  expect(allowed.pendant).toBeUndefined();
  expect((await read(h.cookie,h.env)).pendantV2).toBeUndefined();
  expect((await read(h.memberCookie,v2)).pendantV2).toBeUndefined();
  expect((await read(h.cookie,missing)).pendantV2).toBeUndefined();
  expect((await read(h.cookie,{...v2,RUN_ENV:'production'},PRODUCTION_ORIGIN)).pendantV2).toBeUndefined();
});

it('advertises pairing only to an eligible staging session with the relay on', async () => {
  const h = await harness();
  const read = async (cookie: string, env = h.env, host = STAGING_ORIGIN) => {
    const response = await route(new Request(host + '/api/session', { headers: { cookie } }), env);
    return (await response.json() as { pendant?: boolean }).pendant;
  };
  expect(await read(h.cookie)).toBe(true);
  expect(await read(h.memberCookie)).toBeUndefined();
  expect(await read('')).toBeUndefined();
  const { PENDANT: _switch, ...off } = h.env;
  const { PENDANT_ROOMS: _rooms, ...unbound } = h.env;
  expect(await read(h.cookie, off)).toBeUndefined();
  expect(await read(h.cookie, unbound)).toBeUndefined();
  expect(await read(h.cookie, { ...h.env, RUN_ENV: 'production' }, PRODUCTION_ORIGIN)).toBeUndefined();
});
