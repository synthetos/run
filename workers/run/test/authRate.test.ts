/**
 * The sign-in start limit (`/auth/login`): one count per IPv4 address or IPv6 /64, a coarser one per IPv6 /48, and no
 * write once any of them is at its limit (red-team reviews of the pendant relay, F1, F2 and R2, which found the same
 * pattern here).
 */
import { describe, expect, it } from 'vitest';
import { LOGIN_LIMIT, LOGIN_NETWORK_FACTOR, LOGIN_WINDOW_SECONDS } from '../src/authStore.ts';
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
    // Two /64 counts and their one /48 count.
    expect(rows(h)).toHaveLength(3);
  });

  it(`counts every /64 in one IPv6 /48 together too, at ${LOGIN_NETWORK_FACTOR} times the limit`, async () => {
    expect(LOGIN_NETWORK_FACTOR).toBe(16);
    const h = authEnv('staging', clock);
    const coarse = LOGIN_LIMIT * LOGIN_NETWORK_FACTOR;
    for (let i = 0; i < coarse; i += 1) expect((await start(h, `2001:db8:7:${(i + 1).toString(16)}::1`)).status, String(i)).toBe(302);
    expect((await start(h, '2001:db8:7:ffff::1')).status).toBe(429);
    expect((await start(h, '2001:db8:8:1::1')).status).toBe(302);
  });

  it('a full /48 refuses a new /64 with no write at all', async () => {
    const h = authEnv('staging', clock);
    for (let i = 0; i < LOGIN_LIMIT * LOGIN_NETWORK_FACTOR; i += 1) await start(h, `2001:db8:7:${(i + 1).toString(16)}::1`);
    const before = rows(h);
    for (let i = 0; i < 5; i += 1) expect((await start(h, `2001:db8:7:ff${i}::1`)).status).toBe(429);
    expect(rows(h)).toEqual(before);
  });

  it('a full /64 is refused without counting against its /48', async () => {
    const h = authEnv('staging', clock);
    for (let i = 0; i < LOGIN_LIMIT; i += 1) await start(h, '2001:db8:9:1::1');
    const before = rows(h);
    for (let i = 0; i < 5; i += 1) expect((await start(h, '2001:db8:9:1::2')).status).toBe(429);
    expect(rows(h)).toEqual(before);
  });

  it('a 6to4 address shares its IPv4 address\'s count', async () => {
    const h = authEnv('staging', clock);
    for (let i = 0; i < LOGIN_LIMIT; i += 1) await start(h, '203.0.113.7');
    expect((await start(h, '2002:cb00:7107:5::1')).status).toBe(429);
    expect(rows(h)).toHaveLength(1);
  });

  it('every unreadable address shares one count', async () => {
    const h = authEnv('staging', clock);
    // Headers trims spaces, so the odd spellings here are ones a header keeps.
    for (let i = 0; i < LOGIN_LIMIT; i += 1) await start(h, `fe80::${i}%eth0`);
    expect((await start(h, '[2001:db8::1]')).status).toBe(429);
    expect(rows(h)).toHaveLength(1);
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
