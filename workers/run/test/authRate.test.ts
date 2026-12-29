/**
 * The sign-in start limit (`/auth/login`): one count per IPv4 address or IPv6 /64, and no write once a bucket is at
 * its limit (red-team review of the pendant relay, F1 and F2, which found the same pattern here).
 */
import { describe, expect, it } from 'vitest';
import { LOGIN_LIMIT, LOGIN_WINDOW_SECONDS } from '../src/authStore.ts';
import { route } from '../src/routes.ts';
import { authEnv } from './authHarness.ts';

let now = 2_000_000_000;
const clock = (): number => now;

function start(h: ReturnType<typeof authEnv>, ip: string): Promise<Response> {
  return route(new Request(`${h.origin}/auth/login`, { headers: { 'cf-connecting-ip': ip } }), h.env, undefined, clock);
}

const rows = (h: ReturnType<typeof authEnv>) => h.sql.prepare('SELECT bucket, count FROM login_rate').all() as { bucket: string; count: number }[];

describe('sign-in start limit', () => {
  it('counts every address in one IPv6 /64 together', async () => {
    const h = authEnv('staging', clock);
    for (let i = 0; i < LOGIN_LIMIT; i += 1) expect((await start(h, `2001:db8:1:2::${(i + 1).toString(16)}`)).status).toBe(302);
    expect((await start(h, '2001:db8:1:2:dead:beef:0:1')).status).toBe(429);
    expect((await start(h, '2001:db8:1:3::1')).status).toBe(302);
    expect(rows(h)).toHaveLength(2);
  });

  it('writes nothing for a refused start: the count stays at the limit and no row is added', async () => {
    const h = authEnv('staging', clock);
    for (let i = 0; i < LOGIN_LIMIT; i += 1) await start(h, '203.0.113.7');
    const before = rows(h);
    expect(before).toEqual([{ bucket: expect.any(String) as string, count: LOGIN_LIMIT }]);
    for (let i = 0; i < 5; i += 1) expect((await start(h, '203.0.113.7')).status).toBe(429);
    expect(rows(h)).toEqual(before);
  });

  it('the next window starts a new count', async () => {
    const h = authEnv('staging', clock);
    for (let i = 0; i < LOGIN_LIMIT; i += 1) await start(h, '203.0.113.7');
    expect((await start(h, '203.0.113.7')).status).toBe(429);
    now += LOGIN_WINDOW_SECONDS + 1;
    expect((await start(h, '203.0.113.7')).status).toBe(302);
  });
});
