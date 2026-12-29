/**
 * The route's check order (pendantRoute.ts) when more than one check fails, how it reads headers, and what happens
 * when the counter store fails (Codex review of 1a, items 2 and 5).
 */
import { describe, expect, it } from 'vitest';
import worker from '../src/index.ts';
import { route } from '../src/routes.ts';
import { PENDANT_OPEN_LIMIT } from '../src/pendantLimits.ts';
import type { AuthDatabase } from '../src/authStore.ts';
import { STAGING_ORIGIN } from './authHarness.ts';
import { ROOM } from './pendantHarness.ts';
import { harness, PAIR_ROOM, type Side, upgrade } from './pendantRouteHarness.ts';

type H = Awaited<ReturnType<typeof harness>>;
/** The pair's own room; the 'room' fault uses another valid room id, not bound to the pair's hash. */
const PATH = (side: Side, room = PAIR_ROOM) => `/api/pendant/${room}/${side}`;

/** A request with every listed fault; the others are as a browser on the right page would send them. */
function faulty(h: H, side: Side, faults: readonly string[]): Request {
  const has = (f: string) => faults.includes(f);
  const headers = new Headers({ origin: STAGING_ORIGIN, 'sec-websocket-protocol': `run-pendant.v1, ${side === 'pc' ? h.hash : h.join}`, 'cf-connecting-ip': '203.0.113.7' });
  if (!has('upgrade')) headers.set('upgrade', 'websocket');
  if (has('origin')) headers.set('origin', 'https://evil.example');
  if (has('protocol')) headers.set('sec-websocket-protocol', 'run-pendant.v2, x');
  if (side === 'pc' && !has('session')) headers.set('cookie', h.cookie);
  const path = has('path') ? '/api/pendant/x/phone' : PATH(side, has('room') ? ROOM : PAIR_ROOM);
  return new Request(`${STAGING_ORIGIN}${path}`, { method: has('method') ? 'POST' : 'GET', headers });
}

async function exhaust(h: H, side: Side): Promise<void> {
  for (let i = 0; i < PENDANT_OPEN_LIMIT; i += 1) await route(faulty(h, side, []), h.env);
}

describe('precedence when two checks fail', () => {
  it.each<[Side, string[], number, string]>([
    ['phone', ['path', 'method'], 404, 'not_found'],
    ['phone', ['method', 'upgrade'], 405, 'method_not_allowed'],
    ['phone', ['upgrade', 'origin'], 426, 'upgrade_required'],
    ['phone', ['origin', 'protocol'], 403, 'cross_origin'],
    ['pc', ['origin', 'session'], 403, 'cross_origin'],
    ['pc', ['protocol', 'session'], 400, 'bad_protocol'],
    ['pc', ['limit', 'session'], 429, 'rate_limited'],
    ['phone', ['limit', 'origin'], 403, 'cross_origin'],
    ['phone', ['limit', 'protocol'], 400, 'bad_protocol'],
    ['pc', ['protocol', 'room'], 400, 'bad_protocol'],
    ['pc', ['room', 'limit'], 403, 'room_mismatch'],
    ['pc', ['room', 'session'], 403, 'room_mismatch'],
  ])('%s with %j: %i %s', async (side, faults, status, error) => {
    const h = await harness();
    if (faults.includes('limit')) await exhaust(h, side);
    const sent = h.forwarded.length;
    const res = await route(faulty(h, side, faults.filter((f) => f !== 'limit')), h.env);
    expect([res.status, ((await res.json()) as { error: string }).error]).toEqual([status, error]);
    expect(h.forwarded.length).toBe(sent);
  });

  it('with the switch off, every fault at once is still a bare 404', async () => {
    const h = await harness({ PENDANT: 'off' });
    const res = await route(faulty(h, 'pc', ['method', 'upgrade', 'origin', 'protocol', 'session']), h.env);
    expect([res.status, await res.json()]).toEqual([404, { error: 'not_found' }]);
  });

  it('a request refused before the rate limit writes no counter row', async () => {
    const h = await harness();
    for (const faults of [['path'], ['method'], ['upgrade'], ['origin'], ['protocol']]) await route(faulty(h, 'phone', faults), h.env);
    expect(h.sql.prepare('SELECT * FROM login_rate').all()).toEqual([]);
  });
});

describe('header reading', () => {
  it('header names in any case, and an Upgrade value in any case, are accepted', async () => {
    const h = await harness();
    const request = new Request(`${STAGING_ORIGIN}${PATH('phone')}`, { headers: { UPGRADE: 'WebSocket', Origin: STAGING_ORIGIN, 'Sec-WebSocket-Protocol': `run-pendant.v1, ${h.join}` } });
    expect((await route(request, h.env)).status).toBe(200);
    expect(h.forwarded).toHaveLength(1);
  });

  it.each<[string, Record<string, string>, number]>([
    ['an Origin in other letter case', { origin: STAGING_ORIGIN.toUpperCase() }, 403],
    ['a Sec-Fetch-Site in other letter case', { 'sec-fetch-site': 'Same-Origin' }, 403],
    ['the subprotocol name in other letter case', { 'sec-websocket-protocol': 'RUN-PENDANT.V1, x' }, 400],
  ])('%s is refused (%i): browsers send these exactly', async (_name, extra, status) => {
    const h = await harness();
    const request = upgrade('phone', h.join, extra);
    if (extra['sec-websocket-protocol'] !== undefined) request.headers.set('sec-websocket-protocol', `RUN-PENDANT.V1, ${h.join}`);
    expect((await route(request, h.env)).status).toBe(status);
    expect(h.forwarded).toEqual([]);
  });

  it.each<[string, string, string, number]>([
    ['a repeated Origin, even the same value twice', 'origin', STAGING_ORIGIN, 403],
    ['a repeated Origin with another value', 'origin', 'https://evil.example', 403],
    ['a repeated subprotocol offer', 'sec-websocket-protocol', 'run-pendant.v1, x', 400],
    ['a repeated Upgrade', 'upgrade', 'websocket', 426],
  ])('%s is refused (%i)', async (_name, header, value, status) => {
    const h = await harness();
    const request = upgrade('phone', h.join);
    request.headers.append(header, value);
    expect((await route(request, h.env)).status).toBe(status);
    expect(h.forwarded).toEqual([]);
  });
});

describe('a client that is not a browser', () => {
  it.each<Side>(['pc', 'phone'])('with no Origin, the %s side is refused (403)', async (side) => {
    const h = await harness();
    const request = upgrade(side, side === 'pc' ? h.hash : h.join, side === 'pc' ? { cookie: h.cookie } : {});
    request.headers.delete('origin');
    expect((await route(request, h.env)).status).toBe(403);
    expect(h.forwarded).toEqual([]);
  });

  it('sending the right Origin gets it no further than a browser: the PC side still needs a session', async () => {
    const h = await harness();
    expect((await route(upgrade('pc', h.hash), h.env)).status).toBe(401);
    expect(h.forwarded).toEqual([]);
    // The phone side is forwarded; the room then checks the join value (pendantRoom.test.ts).
    expect((await route(upgrade('phone', h.join), h.env)).status).toBe(200);
  });
});

describe('when the counter store fails', () => {
  it.each<Side>(['phone', 'pc'])('the %s side gets the Worker\'s 500 with no detail, and nothing reaches a room', async (side) => {
    const h = await harness();
    const token = side === 'pc' ? h.hash : h.join;
    const failing: AuthDatabase = {
      prepare: () => {
        throw new Error(`D1 unavailable while counting ${token}`);
      },
    } as unknown as AuthDatabase;
    const request = upgrade(side, token, side === 'pc' ? { cookie: h.cookie } : {});
    const res = await worker.fetch(request, { ...h.env, RUN_AUTH: failing });
    expect(res.status).toBe(500);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const seen = JSON.stringify({ headers: [...res.headers], body: await res.text() });
    expect(seen).toContain('internal_error');
    expect(seen).not.toContain(token);
    expect(seen).not.toContain('D1');
    expect(h.forwarded).toEqual([]);
  });
});
