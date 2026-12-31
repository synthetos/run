import {installPage} from './pendantInstall.ts';
import { dataRoute } from './dataRoute.ts';
/**
 * Routing for the run Worker (ROADMAP P0-04). Kept apart from index.ts
 * because the Workers runtime treats every named export of the main module
 * as an entrypoint.
 *
 * The API is `GET /api/health` and, from P1-05, `GET /api/identity` (the
 * D1 sign-in gate's identity: the run session where sign-in is on, A1-06,
 * then the verified Cloudflare Access identity on staging), and `GET
 * /api/session` (the account panel's read, always 200). `GET /api/avatar`
 * serves the signed-in user's GitHub picture same-origin (avatarRoute.ts).
 * `/auth/*` is the sign-in handoff with accounts (authRoutes.ts), a 404 where
 * sign-in is off. `GET /api/pendant/<room>/<pc|phone>` is the phone pendant relay's WebSocket upgrade
 * (pendantRoute.ts), a 404 unless the pendant is on. Every other `/api/*` path is a 404.
 *
 * `GET /firmware/<owner>/<name>/<tag>/<asset>` (OD-10) serves a listed
 * GitHub release asset through the firmware proxy (firmwareProxy.ts). The
 * Worker runs first for every path (OD-29); the public GitHub list and
 * digest-checked images are available on staging and production.
 */
import type { IdentityBody, SessionBody, RunDataBinding, RunFilesBinding } from '@synthetos/contracts';
import { firmwareAssetPath, firmwareHeaders, NO_CACHE, proxyFirmwareAsset, type FirmwareCache, type FirmwareProxyDeps } from './firmwareProxy.ts';
import { authConfig, type AuthEnv } from './authConfig.ts';
import { authRoute } from './authRoutes.ts';
import { identityOf, lookupSession, runSessionIdentity } from './authSession.ts';
import { API_CACHE_CONTROL, HASHED_ASSET_CACHE_CONTROL, STAGING_HOST } from './headers.ts';
import { loadGithubReleases } from './githubReleaseRoute.ts';
import { PENDANT_API_PREFIX } from './pendantProtocol.ts';
import { pendantRoute, type PendantNamespace } from './pendantRoute.ts';

export const VERSION = '0.0.0';

const associationPaths = new Set(['/.well-known/assetlinks.json', '/.well-known/apple-app-site-association', '/p/']);

function phoneRoute(request: Request, env: Env, url: URL): Response | null {
  const { pathname } = url;
  if (pathname === '/auth/pendant/ios' || pathname === '/auth/pendant/android') {
    return new Response(null, { status: 404, headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  }
  const android = pathname === '/.well-known/assetlinks.json';
  if (android && env.RUN_ENV !== 'staging') return notFound();
  if (env.RUN_ENV !== 'staging' || !associationPaths.has(pathname)) return null;
  if (url.protocol !== 'https:' || url.host !== STAGING_HOST ||
    (request.method !== 'GET' && request.method !== 'HEAD')) return notFound();
  if (pathname === '/p/') return new Response(request.method === 'HEAD' ? null : installPage(), {
    headers: {'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer'},
  });
  const file = association(android);
  return request.method === 'HEAD' ? withoutBody(file) : file;
}

function association(android: boolean): Response {
  const apps = ['YJ6Y72HALX.com.synthetos.pendant.staging'];
  const permission = 'delegate_permission/common.handle_all_urls';
  return json(200, android ? [{
    relation: [permission],
    target: {
      namespace: 'android_app', package_name: 'com.synthetos.pendant.staging',
      sha256_cert_fingerprints: ['E9:DD:8B:29:A3:EB:57:F2:8F:00:94:DF:B1:81:78:8F:A9:94:ED:85:AF:44:E7:37:3A:71:10:F8:C8:F3:7D:24'],
    },
    relation_extensions: {
      [permission]: {
        dynamic_app_link_components: [{ '/': '/auth/pendant/android' }, { '/': '/p/' }, { '/': '*', exclude: true }],
      },
    },
  }] : {
    applinks: { details: [{ appIDs: apps, components: [{ '/': '/p/' }] }] },
    webcredentials: { apps },
  });
}

/** The deployment environments. Set by `vars.RUN_ENV` in wrangler.jsonc. */
export type RunEnvironment = 'production' | 'staging' | 'development';

const ENVIRONMENTS: readonly RunEnvironment[] = ['production', 'staging', 'development'];

/** The static-assets binding (the subset of Cloudflare's `Fetcher` this Worker uses). */
export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env extends AuthEnv {
  readonly PENDANT_SUBJECT_KEY?: string;
  readonly background?: import('./pendantKeys.ts').Background;
  /** The account data Worker (records and files); bound on staging, and in production from go-live. */
  readonly RUN_DATA?: RunDataBinding & RunFilesBinding;
  readonly ASSETS: AssetsBinding;
  readonly RUN_ENV?: string;
  readonly PAUSE_ACCOUNT_WRITES?: string;
  /** Read-only GitHub key for public repositories; CI uploads it with the deploy (githubReleases.ts says why). */
  readonly GITHUB_RELEASES_TOKEN?: string;
  /** Staging only. `on` enables v1, `v2` selects the separate v2 relay. */
  readonly PENDANT?: string;
  /** The pendant rooms (pendantRoom.ts). Absent: every /api/pendant path is a 404. */
  readonly PENDANT_ROOMS?: PendantNamespace;
}

/** The TinyG release list for this request, keyed with the Worker's GitHub key when it has one. */
function releasesFor(env: Env, deps: FirmwareProxyDeps | undefined): NonNullable<FirmwareProxyDeps['releases']> {
  return deps?.releases ?? (() => loadGithubReleases(env.GITHUB_RELEASES_TOKEN));
}

/** Body of `GET /api/health`. The post-deploy smoke test checks `service` and `env`. */
export interface HealthBody {
  readonly status: 'ok' | 'misconfigured';
  readonly service: 'run';
  readonly env: RunEnvironment | null;
  readonly version: string;
}

function isEnvironment(value: unknown): value is RunEnvironment {
  return typeof value === 'string' && (ENVIRONMENTS as readonly string[]).includes(value);
}

/** A JSON API response: never cached, never sniffed (RUN_PLAN §6.4). */
export function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(`${JSON.stringify(body)}\n`, {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': API_CACHE_CONTROL,
      ...extra,
    },
  });
}

function withoutBody(response: Response): Response {
  return new Response(null, response);
}

/**
 * `GET /api/health`. An unknown or missing `RUN_ENV` is reported as
 * `misconfigured` with status 500, so a deploy with the wrong configuration
 * fails the smoke test instead of passing it.
 */
function health(env: Env): Response {
  const runEnv = isEnvironment(env.RUN_ENV) ? env.RUN_ENV : null;
  const body: HealthBody = {
    status: runEnv === null ? 'misconfigured' : 'ok',
    service: 'run',
    env: runEnv,
    version: VERSION,
  };
  return json(runEnv === null ? 500 : 200, body);
}

/**
 * `GET /api/identity`. The run session, where sign-in is on (authConfig.ts: production and staging with the accounts
 * binding, database and secrets); otherwise no identity, so Connect stays refused. `signIn` says whether this host
 * offers sign-in; accounts decides who is admitted (D37). Staging has had no identity of its own since OD-40.
 */
async function identity(request: Request, env: Env): Promise<Response> {
  const auth = authConfig(env, new URL(request.url));
  const signIn = auth !== null;
  const none = (reason: NonNullable<IdentityBody['reason']>): Response => json(401, { identity: null, reason, signIn } satisfies IdentityBody);
  if (auth !== null) {
    const session = await runSessionIdentity(request, auth);
    if (session !== null) return session.canConnect
      ? json(200, { identity: session, signIn } satisfies IdentityBody)
      : none('connect-not-allowed');
  }
  return none(signIn ? 'not-signed-in' : 'not-available-here');
}

/** `GET /api/session`: the account panel's read. Always 200; never the D1 gate (that is `/api/identity`). */
async function session(request: Request, env: Env): Promise<Response> {
  const auth = authConfig(env, new URL(request.url));
  const result = auth === null ? null : await lookupSession(request, auth);
  if (result === 'unavailable') return json(200, { account: null, signIn: true, unavailable: true } satisfies SessionBody);
  const found = identityOf(result);
  const body: SessionBody = {
    account: found === null ? null : { subject: found.subject, display: found.display, canConnect: found.canConnect },
    signIn: auth !== null,
    ...(found?.canConnect && env.RUN_ENV === 'staging' && env.PENDANT === 'v2' && env.PENDANT_ROOMS
      ? { pendantV2: true } : {}),
  };
  return json(200, body);
}

function notFound(): Response {
  return json(404, { error: 'not_found' });
}

/** True for `/api`, `/api/...` (and likewise `/auth`), never for `/apis` or `/api-docs`. */
function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * The Cache API as the firmware proxy's store, keyed by hash under this
 * request's origin. Absent or failing, nothing is cached (the proxy still
 * verifies every body it serves).
 */
function workerFirmwareCache(origin: string): FirmwareCache {
  const store = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  if (store === undefined) return NO_CACHE;
  const key = (sha256: string): string => `${origin}/firmware/.sha256/${sha256}`;
  return {
    async get(sha256) {
      const hit = await store.match(key(sha256));
      return hit === undefined ? undefined : new Uint8Array(await hit.arrayBuffer());
    },
    async put(sha256, bytes) {
      await store.put(key(sha256), new Response(bytes.slice(), { headers: { 'cache-control': 'public, max-age=31536000, immutable' } }));
    },
  };
}

function liveFirmwareDeps(origin: string): FirmwareProxyDeps {
  return { fetch: (url, init) => fetch(url, init), cache: workerFirmwareCache(origin) };
}

/** `GET`/`HEAD /firmware/<owner>/<name>/<tag>/<asset>`: a listed asset, verified, or a 404 (a 502 when GitHub fails). */
async function firmware(request: Request, env: Env, pathname: string, deps: FirmwareProxyDeps): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'method_not_allowed' }, { allow: 'GET, HEAD' });
  const result = await proxyFirmwareAsset(pathname, env.RUN_ENV, deps);
  if (!result.ok) return result.reason === 'upstream' ? json(502, { error: 'upstream_unavailable' }) : notFound();
  return new Response(request.method === 'HEAD' ? null : result.bytes, { status: 200, headers: firmwareHeaders(result.bytes) });
}

function apiRoute(request: Request, env: Env, pathname: string, firmwareDeps?: FirmwareProxyDeps): Response | Promise<Response> {
  const data = dataRoute(request, { pathname, env, releases: releasesFor(env, firmwareDeps) });
  if (data !== null) return data;
  if (pathname === '/api/identity') {
    if (request.method === 'GET') return identity(request, env);
    return json(405, { error: 'method_not_allowed' }, { allow: 'GET' });
  }
  if (pathname === '/api/session') {
    if (request.method === 'GET') return session(request, env);
    return json(405, { error: 'method_not_allowed' }, { allow: 'GET' });
  }
  if (pathname !== '/api/health') return notFound();
  if (request.method === 'GET') return health(env);
  if (request.method === 'HEAD') return withoutBody(health(env));
  return json(405, { error: 'method_not_allowed' }, { allow: 'GET, HEAD' });
}

/** Routes one request. Exported for the tests; production goes through `fetch` below. */
export async function route(request: Request, env: Env, firmwareDeps?: FirmwareProxyDeps, now: () => number = () => Math.floor(Date.now() / 1000)): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const phone = phoneRoute(request, env, url);
  if (phone) return phone;
  if (pathname === '/firmware' || pathname === '/firmware/') return new Response(null, { status: 302, headers: { location: '/update/', 'cache-control': 'no-store' } });
  // Only the app pairing and session upgrades use the relay.
  if (under(pathname, PENDANT_API_PREFIX)) return pendantRoute(request, env, now());
  if (under(pathname, '/api')) return apiRoute(request, env, pathname, firmwareDeps);
  if (under(pathname, '/auth')) return authRoute(request, env, now());
  if (firmwareAssetPath(pathname) !== null) return firmware(request, env, pathname, { ...(firmwareDeps ?? liveFirmwareDeps(url.origin)), releases: releasesFor(env, firmwareDeps) });
  return assetRoute(request, env, pathname);
}

async function assetRoute(request: Request, env: Env, pathname: string): Promise<Response> {
  // Every other request (the Worker runs first for all of them: P1-00 on
  // staging, OD-29 in production). The asset layer answers; the caller
  // applies the headers.
  // `_headers` does not apply to responses the Worker returns, so the
  // immutable cache policy of hashed assets is set here.
  // Hash asset names need no encoding. Refuse encoded or doubled-slash spellings under /assets rather than let
  // the asset service normalize them.
  if (pathname.includes('%') && decodeURIComponent(pathname).startsWith('/assets/')) return notFound();
  if (pathname.startsWith('/assets/') && pathname.includes('//')) return notFound();
  // /assets/serial/* is served like every hashed asset: the page imports it statically, so gating it would stop the
  // whole app (the sign-in link and the stop paths included) for anyone without a session. Web Serial is granted by
  // the document's Permissions-Policy, which the browser enforces and which needs a validated run.connect capability (index.ts).
  const asset = await env.ASSETS.fetch(request);
  if (!under(pathname, '/assets') || asset.status !== 200) return asset;
  const cached = new Response(asset.body, asset);
  cached.headers.set('cache-control', HASHED_ASSET_CACHE_CONTROL);
  return cached;
}
