/**
 * `GET /api/pendant/<room>/<pc|phone>`: the WebSocket upgrades into a phone pendant room (design study slice 1a).
 * `/pendant` itself is not this route: it is left to the static assets for the pendant page.
 *
 * The separate v2 staging switch uses /p/ and /s/ and allows native phone admission.
 * The following checks describe the legacy v1 route only.
 * Every v1 path is a 404 unless all of these hold:
 * - the `PENDANT` variable is exactly `on`;
 * - `RUN_ENV` is exactly `staging`: never `production` or `development`, whatever their variables say;
 * - the `PENDANT_ROOMS` Durable Object binding exists;
 * - sign-in is configured for this host (authConfig.ts): it gives the origin, the rate key and the session check.
 *
 * The check order, fixed: the first check that fails answers, and pendantRouteOrder.test.ts pins it when two fail.
 *  1. the switch above (404 not_found);
 *  2. the path (404 not_found);
 *  3. GET (405 method_not_allowed);
 *  4. a WebSocket upgrade (426 upgrade_required);
 *  5. this host's exact Origin and, when sent, a same-origin Sec-Fetch-Site (403 cross_origin);
 *  6. the `run-pendant.v1, <token>` subprotocol offer (400 bad_protocol);
 *  7. the room id bound to the join hash H (pendantProtocol.ts roomFor): the PC offers H, the phone's join value is
 *     hashed here to H; a room id that is not H's is refused, the PC with 403 room_mismatch, the phone with the bare
 *     403 every phone refusal gets, so a phone learns nothing about the room;
 *  8. a per-address rate limit (429 rate_limited): a keyed hash of the IPv4 address or IPv6 /64, and for IPv6 its
 *     /48 at four times the limit (rateAddress.ts), never the address; past any limit the buckets are only read, and
 *     expired buckets are pruned here (bounded);
 *  9. for the PC side, a signed-in run session (401 not_signed_in) with run.connect (403 connect_not_allowed), then
 *     a per-account limit on PC openings (429), keyed by a keyed hash of the account id.
 * Why this order: 1-7 read only the request, cheapest first, so a dark Worker answers a bare 404 and a malformed,
 * cross-site or unbound request writes nothing and calls nothing. Origin comes before the subprotocol so a cross-site
 * page learns nothing about token parsing. The rate limit is the first write (a counter row) and comes before the
 * session check, so the call to accounts is itself rate-limited. The phone side needs no account: its join value is
 * its only credential. The room is sent only H, never the join value, and compares it with the PC's H.
 *
 * Known limits, for the PC-page slice (red-team review of 1a):
 * - F7, a shared address: openings are counted per address before any other check, so people behind one NAT (or
 *   one IPv6 /64, or four times that per /48) share PENDANT_OPEN_LIMIT, and one of them can use it up for the others for a window. The
 *   trade-off fix, if it matters on staging, is a bucket per (address, room) next to a looser per-address one.
 * - F8, a session that ends while paired: the PC's session is checked once, at opening. A signed-out or revoked
 *   account keeps its room until PAIRED_LIFETIME_MS. The PC page must re-check its session on a timer and end the
 *   room (close its socket) when the session lapses; the relay cannot see the session after the upgrade.
 *
 * Headers are compared exactly as browsers send them: header names are case-insensitive (Headers), the Upgrade value
 * is compared lower-cased, Origin, Sec-Fetch-Site and the subprotocol byte for byte. A repeated header arrives joined
 * with ", " and so fails its check. Origin is a browser policy, not authentication: a non-browser client can send
 * the right one, and still needs a run.connect session for the PC side or the join value for the phone side.
 *
 * The room gets a fresh request with the side and H only. The relay never drives a machine: it carries
 * frames between a phone and a PC tab's main thread and decides nothing about them (SAFETY.md §4.10 rule 1, "The
 * cloud never drives"). That rule's text predates the pendant; its amendment goes to the owner before any page opens
 * this socket.
 */
import { authConfig, type AuthConfig } from './authConfig.ts';
import { keyedHash, readKey } from './authCrypto.ts';
import { phoneCredential } from './pendantCredential.ts';
import { addressBuckets } from './rateAddress.ts';
import { runSessionIdentity } from './authSession.ts';
import { AuthStore } from './authStore.ts';
import { joinHashOf, offeredToken, parsePendantPath, type PendantSide, roomFor } from './pendantProtocol.ts';
import { PENDANT_ACCOUNT_OPEN_LIMIT, PENDANT_NETWORK_FACTOR, PENDANT_OPEN_LIMIT, PENDANT_WINDOW_SECONDS } from './pendantLimits.ts';
import { json, type Env } from './routes.ts';
import * as v2 from './pendantProtocolV2.ts';

/** The subset of a Durable Object namespace binding the route uses. */
export interface PendantNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

function notFound(): Response {
  return json(404, { error: 'not_found' });
}

/** The sign-in configuration when the pendant is on for this request, else null. */
export function pendantConfig(env: Env, url: URL): { config: AuthConfig; rooms: PendantNamespace } | null {
  if (env.PENDANT !== 'on' || env.RUN_ENV !== 'staging') return null;
  const rooms = env.PENDANT_ROOMS;
  const config = authConfig(env, url);
  return rooms === undefined || config === null ? null : { config, rooms };
}

function sameOrigin(request: Request, origin: string): boolean {
  const site = request.headers.get('sec-fetch-site');
  return request.headers.get('origin') === origin && (site === null || site === 'same-origin');
}

/** Counts this opening for the edge address (and its /48) and side; true while under every limit. */
async function withinLimit(request: Request, config: AuthConfig, side: PendantSide, now: number): Promise<boolean> {
  // As in authLogin.ts: IPv6 counts per /64 and, at PENDANT_NETWORK_FACTOR times the limit, per /48, the /48 only
  // for openings the /64 admitted; without CF-Connecting-IP every such request shares one bucket, which fails
  // closed. Past any limit the buckets are only read. Expired buckets are pruned here too (bounded).
  const store = new AuthStore(config.db);
  const ip = request.headers.get('cf-connecting-ip');
  const buckets = await addressBuckets(config.rateKey, ip, PENDANT_OPEN_LIMIT, PENDANT_NETWORK_FACTOR);
  if (!(await counted(store, buckets.map(({ key, limit }) => ({ name: `pendant:${side}:${key}`, limit })), now))) return false;
  await store.pruneRate(now);
  return true;
}

/** Counts one opening in this window's bucket for each count; false when any is over its limit. */
async function counted(store: AuthStore, counts: readonly { name: string; limit: number }[], now: number): Promise<boolean> {
  const slot = Math.floor(now / PENDANT_WINDOW_SECONDS);
  return store.countRate(counts.map(({ name, limit }) => ({ bucket: `${name}:${slot}`, limit })), now);
}

function rateLimited(): Response {
  return json(429, { error: 'rate_limited' }, { 'retry-after': String(PENDANT_WINDOW_SECONDS) });
}

/** The PC side's session check, then its per-account count: null to go on, or the refusal. */
async function pcSession(request: Request, config: AuthConfig, now: number): Promise<Response | null> {
  const identity = await runSessionIdentity(request, config);
  if (identity === null) return json(401, { error: 'not_signed_in' });
  if (!identity.canConnect) return json(403, { error: 'connect_not_allowed' });
  const account = (await keyedHash(config.rateKey, `pendant-account:${identity.subject}`)).slice(0, 32);
  return (await counted(new AuthStore(config.db), [{ name: `pendant:account:${account}`, limit: PENDANT_ACCOUNT_OPEN_LIMIT }], now)) ? null : rateLimited();
}

interface Target {
  readonly room: string;
  readonly side: PendantSide;
  readonly token: string;
}

function forward(request: Request, rooms: PendantNamespace, { room, side, token }: Target): Promise<Response> {
  const inner = new Request(new URL(`/${side}`, request.url), { headers: { upgrade: 'websocket', 'x-pendant-token': token } });
  return rooms.get(rooms.idFromName(room)).fetch(inner);
}

export async function pendantRoute(request: Request, env: Env, now: number): Promise<Response> {
  const url = new URL(request.url);
  if (env.PENDANT === 'v2') return v2Route(request, env, now, url);
  const on = pendantConfig(env, url);
  const target = on === null ? null : parsePendantPath(url.pathname);
  if (on === null || target === null) return notFound();
  if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' }, { allow: 'GET' });
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json(426, { error: 'upgrade_required' }, { upgrade: 'websocket' });
  if (!sameOrigin(request, on.config.runOrigin)) return json(403, { error: 'cross_origin' });
  const token = offeredToken(request.headers.get('sec-websocket-protocol'));
  if (token === null) return json(400, { error: 'bad_protocol' });
  const hash = await boundHash(target, token);
  if (typeof hash !== 'string') return hash;
  if (!(await withinLimit(request, on.config, target.side, now))) return rateLimited();
  const refused = target.side === 'pc' ? await pcSession(request, on.config, now) : null;
  return refused ?? forward(request, on.rooms, { ...target, token: hash });
}

// Separate staging switch: never advertise v2 as a v1 page feature.
async function v2Route(request: Request, env: Env, now: number, url: URL): Promise<Response> {
  const target = v2.parsePendantPath(url.pathname);
  const rooms = env.PENDANT_ROOMS;
  const key = readKey(env.PENDANT_SUBJECT_KEY);
  if (env.RUN_ENV !== 'staging' || !rooms || !target || !key) return notFound();
  const native = target.side === 'phone' && !request.headers.has('origin');
  if (!native && (url.search || url.hash)) return notFound();
  const config = authConfig(env, url);
  if (!config) return notFound();
  const bare = (status: number) => new Response(null, { status });
  if (request.method !== 'GET') return bare(405);
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return bare(426);
  return admitV2(request, { config, rooms, now, env, key, native }, target);
}

type V2Config = { config: AuthConfig; rooms: PendantNamespace; now: number; env:Env; key:Uint8Array<ArrayBuffer>; native:boolean };
type V2Target = NonNullable<ReturnType<typeof v2.parsePendantPath>>;

async function identify(request: Request, context: V2Config, target: V2Target) {
  const { config, env, now, native, key } = context;
  const url = new URL(request.url);
  if (url.search || url.hash) return null;
  if (target.side === 'pc' && request.headers.has('authorization')) return null;
  if (!native && !sameOrigin(request, config.runOrigin)) return null;
  const token = v2.offeredToken(request.headers.get('sec-websocket-protocol'));
  if (!token) return null;
  if (native) {
    const ctx = env.background ?? { waitUntil: () => undefined };
    const credential = await phoneCredential(request.headers.get('authorization'),env,ctx,now);
    if (credential.status !== 200) return null;
    const { sub, sid, clientId } = credential;
    const account = await keyedHash(key,v2.SUBJECT_LABEL + sub);
    return { token, account, phone: { sid, clientId } };
  }
  const identity = await runSessionIdentity(request, config);
  if (!identity?.canConnect) return null;
  const account = await keyedHash(key,v2.SUBJECT_LABEL + identity.subject);
  return { token, account };
}

async function admitV2(request: Request, context: V2Config, target: V2Target): Promise<Response> {
  const {config, now, native} = context;
  const { side, kind } = target;
  const pair = kind === 'pair';
  const bare = (status: number) => new Response(null, { status });
  const within = () => withinLimit(request, config, side, now);
  const charged = pair && !native;
  if (charged && !await within()) return bare(429);
  const denied = async () => bare(charged || await within() ? (native ? 401 : 403) : 429);
  const admitted = await identify(request,context,target);
  if (!admitted) return denied();
  const response = await forwardV2(request,context,target,admitted);
  if (!native && response.status === 403) return denied();
  return response;
}

type Admission = NonNullable<Awaited<ReturnType<typeof identify>>>;

async function forwardV2(request:Request, context:V2Config, target:V2Target, admitted:Admission) {
  const {config, rooms, now} = context;
  const {room,side,kind} = target;
  const pair = kind === 'pair';
  const {account} = admitted;
  const bare = (status:number) => new Response(null,{status});
  const hash = await boundHash(target,admitted.token);
  if (typeof hash !== 'string') return bare(403);
  const count = async (name: string, limit: number) => {
    const store = new AuthStore(config.db);
    const allowed = await counted(store, [{ name, limit }], now);
    if (allowed) await store.pruneRate(now);
    return allowed;
  };
  if (pair && side === 'pc' && !await count('pendant:account:' + account, PENDANT_ACCOUNT_OPEN_LIMIT)) return bare(429);
  const segment = pair ? 'p' : 's';
  const headers = new Headers({ upgrade:'websocket', 'x-account':account, 'x-room':room, 'x-pendant-token':hash });
  if (admitted.phone) headers.set('x-phone',encodeURIComponent(JSON.stringify(admitted.phone)));
  const inner = new Request(new URL('/' + segment + '/' + side, request.url), { headers });
  const response = await rooms.get(rooms.idFromName('v2:' + segment + ':' + room)).fetch(inner);
  if (!pair && side === 'phone' && (response.status === 404 || response.status === 409)) {
    const allowed = await count('pendant:knock:phone:' + account, 4000);
    if (!allowed && response.status === 404) return bare(429);
  }
  return response;
}

/**
 * The join hash H for this side (the PC offers H; the phone offers the join value, hashed here so the room never
 * sees it), when the room id is the one bound to H; else the refusal. The phone's refusal is the room's own bare
 * 403, so it says nothing about whether the room exists.
 */
async function boundHash({ room, side }: { room: string; side: PendantSide }, token: string): Promise<string | Response> {
  const hash = side === 'pc' ? token : await joinHashOf(token);
  if (hash !== null && (await roomFor(hash)) === room) return hash;
  return side === 'pc' ? json(403, { error: 'room_mismatch' }) : new Response(null, { status: 403 });
}
