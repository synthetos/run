import { expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { STAGING_ORIGIN, PRODUCTION_ORIGIN } from './authHarness.ts';
import { harness } from './pendantRouteHarness.ts';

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
