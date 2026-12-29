/**
 * The pendant's opening limits (red-team review of 1a, F1, F2): one count per IPv4 address or IPv6 /64 and side, no
 * write once a bucket is at its limit, and expired pendant buckets pruned on the pendant path.
 */
import { describe, expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { PENDANT_OPEN_LIMIT } from '../src/pendantLimits.ts';
import { harness, upgrade } from './pendantRouteHarness.ts';

type H = Awaited<ReturnType<typeof harness>>;
const rows = (h: H) => h.sql.prepare('SELECT bucket, count FROM login_rate ORDER BY bucket').all() as { bucket: string; count: number }[];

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
