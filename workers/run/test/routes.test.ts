/**
 * The run Worker's routes and handler (ROADMAP P0-04): `/api/*` is 404
 * except `/api/health`, `/api/identity` and `/api/session`; `/auth/*` is 404
 * where sign-in is off; every response, including errors and proxied assets,
 * carries the security headers (serial granted only on a deployed Worker's own
 * host, P1-00, OD-29).
 */
import { describe, expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import worker from '../src/index.ts';
import { type Env, route, VERSION } from '../src/routes.ts';
import { grantsSerial, HASHED_ASSET_CACHE_CONTROL, SECURITY_HEADERS, securityHeadersFor, SERIAL_GRANTED_SECURITY_HEADERS } from '../src/headers.ts';

const ORIGIN = 'https://run.synthetos.com';

interface RecordingAssets {
  readonly seen: string[];
  fetch(request: Request): Promise<Response>;
}

/** An ASSETS binding that records what reached it. */
function assets(): RecordingAssets {
  const seen: string[] = [];
  return {
    seen,
    fetch(request: Request): Promise<Response> {
      seen.push(new URL(request.url).pathname);
      return Promise.resolve(new Response('<!doctype html><div id="app"></div>', { headers: { 'content-type': new URL(request.url).pathname.startsWith('/assets/') ? 'text/javascript' : 'text/html' } }));
    },
  };
}

/** An environment; `null` leaves RUN_ENV unset. */
function env(runEnv: string | null = 'production'): Env & { ASSETS: RecordingAssets } {
  return runEnv === null ? { ASSETS: assets() } : { ASSETS: assets(), RUN_ENV: runEnv };
}

const req = (path: string, method = 'GET'): Request => new Request(`${ORIGIN}${path}`, { method });

/** The exact set the Worker must send for `runEnv` at `origin`: serial granted only on its own deployed host (P1-00, OD-29). */
function expectSecurityHeaders(res: Response, runEnv: string | null = 'production', origin = ORIGIN): void {
  const expected = securityHeadersFor(grantsSerial(runEnv ?? undefined, new URL(origin)));
  for (const [name, value] of Object.entries(expected)) expect(res.headers.get(name), name).toBe(value);
}

describe('VERSION', () => {
  it('equals the package.json version', () => {
    expect(VERSION).toBe(pkg.version);
  });
});

describe('GET /api/health', () => {
  it.each(['production', 'staging', 'development'])('reports ok for RUN_ENV=%s, as uncached JSON', async (runEnv) => {
    const res = await worker.fetch(req('/api/health'), env(runEnv));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ status: 'ok', service: 'run', env: runEnv, version: VERSION });
    expectSecurityHeaders(res, runEnv);
  });

  it.each([null, '', 'prod', 'Production'])('reports misconfigured with 500 when RUN_ENV is %j', async (runEnv) => {
    const res = await worker.fetch(req('/api/health'), env(runEnv));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ status: 'misconfigured', env: null });
  });

  it('answers HEAD with headers and no body', async () => {
    const res = await worker.fetch(req('/api/health', 'HEAD'), env());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
    expectSecurityHeaders(res);
  });

  it.each(['POST', 'PUT', 'DELETE', 'PATCH'])('refuses %s with 405', async (method) => {
    const res = await worker.fetch(req('/api/health', method), env());
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD');
    expectSecurityHeaders(res);
  });
});

describe('every other /api and /auth path is a 404 in Phase 0', () => {
  it.each(['/api', '/api/', '/api/healthz', '/api/health/', '/api/projects', '/auth', '/auth/login', '/auth/callback'])('%s', async (path) => {
    const e = env();
    const res = await worker.fetch(req(path), e);
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'not_found' });
    expectSecurityHeaders(res);
    expect(e.ASSETS.seen).toEqual([]);
  });
});

describe('anything else goes to the asset layer, still with the headers', () => {
  it.each(['/', '/apis', '/api-docs', '/authors', '/safety/'])('%s', async (path) => {
    const e = env();
    const res = await worker.fetch(req(path), e);
    expect(e.ASSETS.seen).toEqual([path]);
    expect(res.status).toBe(200);
    expectSecurityHeaders(res);
  });
});

describe('errors', () => {
  it('a throwing route becomes a 500 with the headers and no detail', async () => {
    const broken: Env = {
      ASSETS: {
        fetch(): Promise<Response> {
          return Promise.reject(new Error('secret internal detail'));
        },
      },
      RUN_ENV: 'production',
    };
    const res = await worker.fetch(req('/'), broken);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('secret');
    expect(JSON.parse(text)).toEqual({ error: 'internal_error' });
    expectSecurityHeaders(res);
  });

  it('route() itself adds no headers: the handler is the single place that does', async () => {
    const res = await route(req('/api/health'), env());
    expect(res.headers.get('content-security-policy')).toBeNull();
  });
});

describe('OD-29, OD-40: serial=(self) only on a deployed Worker\'s own host with a validated session, decided per request', () => {
  const STAGING = 'https://staging.run.synthetos.com';
  const at = (origin: string, path: string, method = 'GET'): Request => new Request(`${origin}${path}`, { method });
  const pp = (res: Response): string | null => res.headers.get('permissions-policy');

  it.each(['/', '/safety/', '/no-such-page', '/assets/workspace-abc12345.js', '/api/health', '/api/nope', '/auth/login'])(
    'OD-40: unconfigured staging denies serial on %s to an anonymous request, with every other header unchanged',
    async (path) => {
      const res = await worker.fetch(at(STAGING, path), env('staging'));
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(res.headers.get(name), name).toBe(value);
    },
  );

  it.each(['/', '/safety/', '/no-such-page', '/assets/workspace-abc12345.js', '/api/health', '/api/nope', '/auth/login'])(
    'OD-29: unconfigured production denies serial on %s, with every other header unchanged',
    async (path) => {
      const res = await worker.fetch(at(ORIGIN, path), env('production'));
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(res.headers.get(name), name).toBe(value);
    },
  );

  it.each([
    ['production Worker, staging host', 'production', STAGING],
    ['staging Worker, production host', 'staging', ORIGIN],
    ['development Worker, staging host', 'development', STAGING],
    ['no RUN_ENV, staging host', null, STAGING],
  ])('%s: serial=()', async (_name, runEnv, origin) => {
    for (const path of ['/', '/api/health', '/assets/a-abc12345.js']) {
      const res = await worker.fetch(at(origin, path), env(runEnv));
      expect(pp(res), `${origin}${path}`).toBe(SECURITY_HEADERS['permissions-policy']);
      expectSecurityHeaders(res, runEnv, origin);
    }
  });

  it('an error inside the Worker on staging still gets the fail-closed set and no detail', async () => {
    const broken: Env = { RUN_ENV: 'staging', ASSETS: { fetch: () => Promise.reject(new Error('boom')) } };
    const res = await worker.fetch(at(STAGING, '/'), broken);
    expect(res.status).toBe(500);
    expect(pp(res)).toBe(SECURITY_HEADERS['permissions-policy']);
    expect(pp(res)).not.toBe(SERIAL_GRANTED_SECURITY_HEADERS['permissions-policy']);
  });

  it('a hashed asset the Worker serves gets the immutable cache policy; other paths and failures do not', async () => {
    const e = env('staging');
    expect((await worker.fetch(at(STAGING, '/assets/workspace-abc12345.js'), e)).headers.get('cache-control')).toBe(HASHED_ASSET_CACHE_CONTROL);
    expect((await worker.fetch(at(STAGING, '/'), e)).headers.get('cache-control')).toBe('no-store');
    const missing: Env = { RUN_ENV: 'staging', ASSETS: { fetch: () => Promise.resolve(new Response('nope', { status: 404 })) } };
    expect((await worker.fetch(at(STAGING, '/assets/gone-abc12345.js'), missing)).headers.get('cache-control')).toBeNull();
    expect((await worker.fetch(at(STAGING, '/assetsx/a.js'), e)).headers.get('cache-control')).toBe('no-store');
  });
});

describe('route dispatch without a signed-in session', () => {
  it.each([
    ['/api/identity', [401, 405, 405], 'GET'],
    ['/api/session', [200, 405, 405], 'GET'],
    ['/api/health', [200, 200, 405], 'GET, HEAD'],
    ['/api/catalog/tools', [200, 405, 405], 'GET'],
    ['/api/other', [404, 404, 404], null],
    ['/auth/login', [404, 404, 404], null],
    ['/firmware', [302, 302, 302], null],
    ['/firmware/', [302, 302, 302], null],
    ['/assets/a%20b', [404, 404, 404], null],
    ['/assets/a//b', [404, 404, 404], null],
    ['/assets/a.js', [200, 200, 200], null],
    ['/safety/', [200, 200, 200], null],
  ] as const)('%s keeps its method policy and asset boundary', async (path, [get, head, write], allow) => {
    for (const method of ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'PUT', 'OPTIONS']) {
      const e = env();
      const res = await route(req(path, method), e);
      expect(res.status, method).toBe(method === 'GET' ? get : method === 'HEAD' ? head : write);
      if (res.status === 405) expect(res.headers.get('allow')).toBe(allow);
      if (res.status === 302) expect(res.headers.get('location')).toBe('/update/');
      expect(e.ASSETS.seen).toEqual(path === '/safety/' || path === '/assets/a.js' ? [path] : []);
    }
  });
});
