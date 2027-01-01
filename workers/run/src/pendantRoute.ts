/** Staging app pairing and session rooms. The unprefixed v1 route is retired. */
import { authConfig, type AuthConfig } from './authConfig.ts';
import { keyedHash, readKey } from './authCrypto.ts';
import { phoneCredential } from './pendantCredential.ts';
import { addressBuckets } from './rateAddress.ts';
import { runSessionIdentity } from './authSession.ts';
import { AuthStore } from './authStore.ts';
import { joinHashOf, type PendantSide, roomFor } from './pendantProtocol.ts';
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

function sameOrigin(request: Request, origin: string): boolean {
  const site = request.headers.get('sec-fetch-site');
  return request.headers.get('origin') === origin && (site === null || site === 'same-origin');
}

/** Counts this opening for the edge address (and its /48) and side; true while under every limit. */
async function withinLimit(request: Request, config: AuthConfig, side: PendantSide | 'local-p' | 'local-s', now: number): Promise<boolean> {
  // As in authLogin.ts: IPv6 counts per /64 and, at PENDANT_NETWORK_FACTOR times the limit, per /48, the /48 only
  // for openings the /64 admitted; without CF-Connecting-IP every such request shares one bucket, which fails
  // closed. Past any limit the buckets are only read. Expired buckets are pruned here too (bounded).
  const store = new AuthStore(config.db);
  const ip = request.headers.get('cf-connecting-ip');
  const buckets = await addressBuckets(config.rateKey, ip, side==='local-s'?2000:PENDANT_OPEN_LIMIT, PENDANT_NETWORK_FACTOR);
  if (!(await counted(store, buckets.map(({ key, limit }) => ({ name: `pendant:${side}:${key}`, limit })), now))) return false;
  await store.pruneRate(now);
  return true;
}

/** Counts one opening in this window's bucket for each count; false when any is over its limit. */
async function counted(store: AuthStore, counts: readonly { name: string; limit: number }[], now: number): Promise<boolean> {
  const slot = Math.floor(now / PENDANT_WINDOW_SECONDS);
  return store.countRate(counts.map(({ name, limit }) => ({ bucket: `${name}:${slot}`, limit })), now);
}

export async function pendantRoute(request: Request, env: Env, now: number): Promise<Response> {
  if (env.PENDANT !== 'v2') return notFound();
  return v2Route(request, env, now, new URL(request.url));
}

function roomPath(path:string) {
  const local=path.startsWith('/api/pendant/local/');
  return {local,target:v2.parsePendantPath(local?path.replace('/local/','/'):path)};
}

async function v2Route(request: Request, env: Env, now: number, url: URL): Promise<Response> {
  const {local,target}=roomPath(url.pathname);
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
  const context = { config, rooms, now, env, key, native, local };
  if (local && target.side === 'phone') return localPhone(request,context,target);
  return admitV2(request, context, target);
}

type V2Config = { config: AuthConfig; rooms: PendantNamespace; now: number; env:Env; key:Uint8Array<ArrayBuffer>; native:boolean; local:boolean };
type V2Target = NonNullable<ReturnType<typeof v2.parsePendantPath>>;

async function localPhone(request:Request, context:V2Config, target:V2Target) {
  const {config,rooms,now}=context;
  if (!await withinLimit(request,config,target.kind==='session'?'local-s':'local-p',now)) return new Response(null,{status:429});
  return forwardLocalPhone(request,rooms,target);
}

// Shared with the loopback test after its own origin and transport checks.
export async function forwardLocalPhone(request:Request, rooms:PendantNamespace, target:V2Target) {
  const segment=target.kind==='pair'?'p':'s';
  const deny=()=>new Response(null,{status:403});
  const url=new URL(request.url);
  if(url.search || url.hash || ['origin','authorization','cookie'].some(name=>request.headers.has(name))) return deny();
  const token=v2.offeredToken(request.headers.get('sec-websocket-protocol'),v2.LOCAL_PROTOCOL);
  const hash=token && await boundHash(target,token);
  if(typeof hash!=='string') return deny();
  const room='local:'+target.room;
  const headers={upgrade:'websocket','x-room':room,'x-pendant-token':hash};
  const inner=new Request(new URL('/'+segment+'/phone',url),{headers});
  const response=await rooms.get(rooms.idFromName('v2:'+segment+':'+room)).fetch(inner);
  return segment==='p' && response.status===404 ? deny() : response;
}

async function identify(request: Request, context: V2Config, target: V2Target) {
  const { config, env, now, native, key } = context;
  const url = new URL(request.url);
  if (url.search || url.hash) return null;
  if (target.side === 'pc' && request.headers.has('authorization')) return null;
  if (!native && !sameOrigin(request, config.runOrigin)) return null;
  const token = v2.offeredToken(request.headers.get('sec-websocket-protocol'),context.local?v2.LOCAL_PROTOCOL:v2.PENDANT_PROTOCOL);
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
  const {side,kind} = target;
  const room=context.local?'local:'+target.room:target.room;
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
