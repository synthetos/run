import { expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { accountEnv, SESSION_COOKIE } from './accountHarness.ts';

it.each(['production', 'staging'] as const)('pauses only account writes on %s', async environment => {
  const { env, origin, actors } = accountEnv(environment);
  const paused = { ...env, PAUSE_ACCOUNT_WRITES: 'true' };
  const request = (path: string, method = 'GET') => new Request(origin + path, {
    method, headers: { origin, cookie: SESSION_COOKIE, 'x-synthetos-request': '1', 'content-type': 'application/json' },
    ...(method === 'PUT' ? { body: JSON.stringify({ parent_rev: null, content: {} }) } : {}),
  });
  for (const path of ['/api/records', '/api/records/tool/mine.one', '/api/files', '/api/files/' + 'a'.repeat(64)]) {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const res = await route(request(path, method), paused);
      expect(res.status).toBe(503);
      expect(res.headers.get('retry-after')).toBe('60');
      expect(await res.json()).toEqual({ error: 'writes_paused' });
    }
  }
  expect(actors).toHaveLength(0);
  for (const path of ['/api/files', '/api/records/tool', '/api/session']) expect((await route(request(path), paused)).status).toBe(200);
  expect((await route(request('/api/files-extra', 'POST'), paused)).status).toBe(404);
  for (const enabled of [env, { ...env, PAUSE_ACCOUNT_WRITES: 'false' }]) {
    expect((await route(request('/api/records/tool/mine.one', 'PUT'), enabled)).status).toBe(409);
  }
  expect(actors).toHaveLength(4);
});
