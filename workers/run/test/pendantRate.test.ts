/**
 * The pendant's opening limits (red-team review of 1a, F1, F2): one count per IPv4 address or IPv6 /64 and side, no
 * write once a bucket is at its limit, and expired pendant buckets pruned on the pendant path.
 */
import { describe, expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { PENDANT_ACCOUNT_OPEN_LIMIT, PENDANT_OPEN_LIMIT } from '../src/pendantLimits.ts';
import { SESSION_COOKIE } from '../src/authCookies.ts';
import { harness, upgrade } from './pendantRouteHarness.ts';

type H = Awaited<ReturnType<typeof harness>>;
const rows = (h: H) => h.sql.prepare('SELECT bucket, count FROM login_rate ORDER BY bucket').all() as { bucket: string; count: number }[];

describe('opening limit per PC account', () => {
  it(`allows ${PENDANT_ACCOUNT_OPEN_LIMIT} PC openings per account per window, from any addresses`, async () => {
    const h = await harness();
    const pc = (ip: string, cookie = h.cookie) => route(upgrade('pc', h.hash, { cookie, 'cf-connecting-ip': ip }), h.env);
    for (let i = 0; i < PENDANT_ACCOUNT_OPEN_LIMIT; i += 1) expect((await pc(`198.51.100.${i + 1}`)).status).toBe(200);
    const limited = await pc('198.51.100.200');
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
    // Another account is counted on its own; the phone side has no account count.
    const second = h.accounts.seedSession('tester');
    Object.assign(second.session, { sub: 'usr_01JTESTOTHER00000000000000' });
    const other = `${SESSION_COOKIE}=${second.token}`;
    expect((await pc('198.51.100.201', other)).status).toBe(200);
    expect((await route(upgrade('phone', h.join, { 'cf-connecting-ip': '198.51.100.202' }), h.env)).status).toBe(200);
  });

  it('keys the account count by a keyed hash of the account id, never the id', async () => {
    const h = await harness();
    await route(upgrade('pc', h.hash, { cookie: h.cookie }), h.env);
    const buckets = rows(h).map((r) => r.bucket);
    expect(buckets.filter((b) => b.startsWith('pendant:account:'))).toHaveLength(1);
    expect(JSON.stringify(buckets)).not.toContain('usr_');
  });

  it('is counted only after the session check: a refused PC uses none of it', async () => {
    const h = await harness();
    await route(upgrade('pc', h.hash), h.env);
    await route(upgrade('pc', h.hash, { cookie: h.memberCookie }), h.env);
    expect(rows(h).filter((r) => r.bucket.startsWith('pendant:account:'))).toEqual([]);
  });
});

describe('opening limit per address', () => {
  it('counts every address in one IPv6 /64 together', async () => {
    const h = await harness();
    for (let i = 0; i < PENDANT_OPEN_LIMIT; i += 1) {
      expect((await route(upgrade('phone', h.join, { 'cf-connecting-ip': `2001:db8:1:2::${(i + 1).toString(16)}` }), h.env)).status).toBe(200);
    }
    expect((await route(upgrade('phone', h.join, { 'cf-connecting-ip': '2001:db8:1:2:aaaa::1' }), h.env)).status).toBe(429);
    expect((await route(upgrade('phone', h.join, { 'cf-connecting-ip': '2001:db8:1:3::1' }), h.env)).status).toBe(200);
  });

  it('writes nothing once a bucket is at its limit', async () => {
    const h = await harness();
    for (let i = 0; i < PENDANT_OPEN_LIMIT; i += 1) await route(upgrade('phone', h.join), h.env);
    const before = rows(h);
    expect(before.map((r) => r.count)).toEqual([PENDANT_OPEN_LIMIT]);
    for (let i = 0; i < 5; i += 1) expect((await route(upgrade('phone', h.join), h.env)).status).toBe(429);
    expect(rows(h)).toEqual(before);
  });

  it('prunes expired buckets on the pendant path (bounded, like sign-in)', async () => {
    const h = await harness();
    h.sql.prepare('INSERT INTO login_rate(bucket,count,expires_at) VALUES(?,?,?)').run('pendant:phone:old:1', 3, 1);
    await route(upgrade('phone', h.join), h.env);
    expect(rows(h).map((r) => r.bucket)).not.toContain('pendant:phone:old:1');
  });
});
