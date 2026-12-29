import { describe, expect, it } from 'vitest';
import { route, type Env } from '../src/routes.ts';
import { SESSION_COOKIE } from '../src/authCookies.ts';
import { PENDANT_OPEN_LIMIT } from '../src/pendantLimits.ts';
import type { PendantNamespace } from '../src/pendantRoute.ts';
import { authEnv, STAGING_ORIGIN } from './authHarness.ts';
import { joinPair, ROOM } from './pendantHarness.ts';

const now = () => Math.floor(Date.now() / 1000);

function fakeRooms() {
  const forwarded: { name: string; request: Request }[] = [];
  const rooms: PendantNamespace = {
    idFromName: (name) => ({ name }),
    get: (id) => ({
      fetch: (request) => {
        forwarded.push({ name: (id as { name: string }).name, request });
        return Promise.resolve(new Response('room', { status: 200 }));
      },
    }),
  };
  return { rooms, forwarded };
}

async function harness(overrides: Partial<Env> = {}) {
  const h = authEnv('staging', now);
  const { rooms, forwarded } = fakeRooms();
  const env: Env = { ...h.env, PENDANT: 'on', PENDANT_ROOMS: rooms, ...overrides };
  const { token } = h.accounts.seedSession('tester');
  const member = h.accounts.seedSession('member').token;
  const pair = await joinPair();
  return { ...h, env, forwarded, cookie: `${SESSION_COOKIE}=${token}`, memberCookie: `${SESSION_COOKIE}=${member}`, ...pair };
}

type Side = 'pc' | 'phone';
function upgrade(side: Side, token: string, extra: Record<string, string> = {}, path = `/api/pendant/${ROOM}/${side}`): Request {
  return new Request(`${STAGING_ORIGIN}${path}`, {
    headers: { upgrade: 'websocket', origin: STAGING_ORIGIN, 'sec-websocket-protocol': `run-pendant.v1, ${token}`, 'cf-connecting-ip': '203.0.113.7', ...extra },
  });
}

describe('the socket lives under /api, so /pendant stays free for the pendant page', () => {
  it('with the pendant on, /pendant and /pendant/... go to the static assets, never to the relay', async () => {
    const h = await harness();
    const served: string[] = [];
    h.env.ASSETS.fetch = (request) => {
      served.push(new URL(request.url).pathname);
      return Promise.resolve(new Response('page', { headers: { 'content-type': 'text/html' } }));
    };
    for (const path of ['/pendant', '/pendant/', `/pendant/${ROOM}/phone`]) {
      const res = await route(upgrade('phone', h.join, {}, path), h.env);
      expect(await res.text()).toBe('page');
    }
    expect(served).toEqual(['/pendant', '/pendant/', `/pendant/${ROOM}/phone`]);
    expect(h.forwarded).toEqual([]);
  });
});

describe('the switch: everything under /api/pendant is a 404 unless the pendant is on here', () => {
  it.each([
    ['the switch unset', { PENDANT: undefined }],
    ['the switch not exactly "on"', { PENDANT: 'true' }],
    ['production, even with the switch on', { RUN_ENV: 'production' }],
    ['no rooms binding', { PENDANT_ROOMS: undefined }],
    ['sign-in not configured (no rate key, no session check)', { RUN_RATE_KEY: undefined }],
  ])('%s', async (_name, overrides) => {
    const h = await harness(overrides as Partial<Env>);
    for (const request of [upgrade('pc', h.hash, { cookie: h.cookie }), upgrade('phone', h.join), new Request(`${STAGING_ORIGIN}/api/pendant`)]) {
      const res = await route(request, h.env);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
    expect(h.forwarded).toEqual([]);
  });

  it('a production Worker never serves it, whatever its variables say', async () => {
    const h = authEnv('production', now);
    const { rooms, forwarded } = fakeRooms();
    const env: Env = { ...h.env, PENDANT: 'on', PENDANT_ROOMS: rooms };
    const res = await route(new Request(`https://run.synthetos.com/api/pendant/${ROOM}/phone`, { headers: { upgrade: 'websocket', origin: 'https://run.synthetos.com' } }), env);
    expect(res.status).toBe(404);
    expect(forwarded).toEqual([]);
  });
});

describe('request checks, in order', () => {
  it('refuses malformed paths with 404', async () => {
    const h = await harness();
    for (const path of ['/api/pendant', `/api/pendant/${ROOM}`, `/api/pendant/${ROOM}/tablet`, '/api/pendant/short/pc', `/api/pendant/${ROOM}/pc/extra`]) {
      expect((await route(upgrade('phone', h.join, {}, path), h.env)).status).toBe(404);
    }
    expect(h.forwarded).toEqual([]);
  });

  it('refuses other methods with 405', async () => {
    const h = await harness();
    const res = await route(new Request(`${STAGING_ORIGIN}/api/pendant/${ROOM}/phone`, { method: 'POST', headers: { upgrade: 'websocket', origin: STAGING_ORIGIN } }), h.env);
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET');
  });

  it('refuses a request that is not a WebSocket upgrade with 426', async () => {
    const h = await harness();
    const res = await route(new Request(`${STAGING_ORIGIN}/api/pendant/${ROOM}/phone`, { headers: { origin: STAGING_ORIGIN } }), h.env);
    expect(res.status).toBe(426);
  });

  it.each<[string, Record<string, string>]>([
    ['no Origin', { origin: '' }],
    ['another origin', { origin: 'https://evil.example' }],
    ['the production origin', { origin: 'https://run.synthetos.com' }],
    ['a cross-site fetch', { 'sec-fetch-site': 'cross-site' }],
  ])('refuses %s with 403', async (_name, extra) => {
    const h = await harness();
    const request = upgrade('phone', h.join, extra);
    if (extra['origin'] === '') request.headers.delete('origin');
    expect((await route(request, h.env)).status).toBe(403);
    expect(h.forwarded).toEqual([]);
  });

  it('refuses a missing or malformed subprotocol token with 400', async () => {
    const h = await harness();
    for (const header of ['', 'run-pendant.v1', `run-pendant.v2, ${h.join}`, 'run-pendant.v1, short']) {
      expect((await route(upgrade('phone', h.join, { 'sec-websocket-protocol': header }), h.env)).status).toBe(400);
    }
    expect(h.forwarded).toEqual([]);
  });

  it(`limits openings per edge address and side: ${PENDANT_OPEN_LIMIT} per window, then 429`, async () => {
    const h = await harness();
    for (let i = 0; i < PENDANT_OPEN_LIMIT; i += 1) expect((await route(upgrade('phone', h.join), h.env)).status).toBe(200);
    const limited = await route(upgrade('phone', h.join), h.env);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
    // Another address, and the PC side, have their own counts. The address is stored only as a keyed hash.
    expect((await route(upgrade('phone', h.join, { 'cf-connecting-ip': '198.51.100.2' }), h.env)).status).toBe(200);
    expect((await route(upgrade('pc', h.hash, { cookie: h.cookie }), h.env)).status).toBe(200);
    const buckets = h.sql.prepare('SELECT bucket FROM login_rate').all() as { bucket: string }[];
    expect(buckets.every((b) => !b.bucket.includes('203.0.113.7') && b.bucket.startsWith('pendant:'))).toBe(true);
  });
});

describe('who may open which side', () => {
  it('the PC side needs a signed-in run session with run.connect', async () => {
    const h = await harness();
    expect((await route(upgrade('pc', h.hash), h.env)).status).toBe(401);
    expect((await route(upgrade('pc', h.hash, { cookie: h.memberCookie }), h.env)).status).toBe(403);
    expect(h.forwarded).toEqual([]);
    expect((await route(upgrade('pc', h.hash, { cookie: h.cookie }), h.env)).status).toBe(200);
  });

  it('the phone side needs no account: the join value is its only credential, checked by the room', async () => {
    const h = await harness();
    expect((await route(upgrade('phone', h.join), h.env)).status).toBe(200);
  });

  it('forwards a fresh request to the room named by the path: side and token only, nothing else from the client', async () => {
    const h = await harness();
    await route(upgrade('pc', h.hash, { cookie: h.cookie, 'x-pendant-token': 'smuggled' }), h.env);
    const [sent] = h.forwarded;
    expect(sent?.name).toBe(ROOM);
    expect(new URL(sent?.request.url ?? '').pathname).toBe('/pc');
    expect(sent?.request.headers.get('x-pendant-token')).toBe(h.hash);
    expect(sent?.request.headers.get('upgrade')).toBe('websocket');
    expect(sent?.request.headers.get('cookie')).toBeNull();
    expect(sent?.request.headers.get('origin')).toBeNull();
  });
});
