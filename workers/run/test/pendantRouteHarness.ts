/** A staging Worker environment with the pendant on, a fake rooms namespace that records what it is sent, and upgrades. */
import type { Env } from '../src/routes.ts';
import { SESSION_COOKIE } from '../src/authCookies.ts';
import type { PendantNamespace } from '../src/pendantRoute.ts';
import { authEnv, STAGING_ORIGIN } from './authHarness.ts';
import { joinPair, ROOM } from './pendantHarness.ts';

export const now = () => Math.floor(Date.now() / 1000);

export function fakeRooms() {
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

export async function harness(overrides: Partial<Env> = {}) {
  const h = authEnv('staging', now);
  const { rooms, forwarded } = fakeRooms();
  const env: Env = { ...h.env, PENDANT: 'on', PENDANT_ROOMS: rooms, ...overrides };
  const { token } = h.accounts.seedSession('tester');
  const member = h.accounts.seedSession('member').token;
  const pair = await joinPair();
  return { ...h, env, forwarded, cookie: `${SESSION_COOKIE}=${token}`, memberCookie: `${SESSION_COOKIE}=${member}`, ...pair };
}

export type Side = 'pc' | 'phone';

export function upgrade(side: Side, token: string, extra: Record<string, string> = {}, path = `/api/pendant/${ROOM}/${side}`): Request {
  return new Request(`${STAGING_ORIGIN}${path}`, {
    headers: { upgrade: 'websocket', origin: STAGING_ORIGIN, 'sec-websocket-protocol': `run-pendant.v1, ${token}`, 'cf-connecting-ip': '203.0.113.7', ...extra },
  });
}
