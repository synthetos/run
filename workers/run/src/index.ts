/**
 * The run Worker (ROADMAP P0-04, RUN_PLAN §5.2, §6.3, §6.4).
 *
 * The Worker runs first for every path, in production (OD-29) as on staging
 * (P1-00), so that it can grant Web Serial to the documents of its own host:
 * `serial=(self)` only when `grantsSerial` holds (production needs a validated run.connect capability except the exact open update HTML page; RUN_ENV and host match:
 * staging on staging.run.synthetos.com, production on run.synthetos.com),
 * the fail-closed set in every other case. Every response the Worker returns
 * goes through `withSecurityHeaders`, including errors and any asset request
 * that reaches it.
 *
 * Routes live in routes.ts. This module exports only the handler and the
 * pendant room class: the Workers runtime treats every named export of the
 * main module as an entrypoint. PendantRoom is a Durable Object class, which
 * Cloudflare uses only where wrangler.jsonc declares it (staging); it is not
 * a service entrypoint and receives nothing but the relay's own requests.
 *
 * This Worker holds no machine logic and is never trusted for safety. It may
 * import only `contracts` (and `auth-core` later) (RUN_PLAN §5.3,
 * dependency-cruiser `worker-imports-only-contracts`). The network is never
 * in the motion or stop path (SAFETY §4.10).
 */
import { grantsSerial, securityHeadersFor, withSecurityHeaders } from './headers.ts';
import { serialSession } from './serialSession.ts';
import { type Background, refreshKeys } from './pendantKeys.ts';
import { type Env, json, route } from './routes.ts';

export { PendantRoom } from './pendantRoom.ts';

function requestEnv(env:Env, ctx?:Background):Env {
  return ctx && env.PENDANT === 'v2' ? { ...env, background:ctx } : env;
}

function fillStagingKeys(request:Request, env:Env, ctx?:Background):void {
  if (env.RUN_ENV !== 'staging' || request.headers.get('x-run-deploy') !== '1') return;
  if (new URL(request.url).pathname === '/api/health') {
    ctx?.waitUntil(refreshKeys(env,'deploy',Math.floor(Date.now()/1000)));
  }
}

export default {
  scheduled(_event: unknown, env: Env): Promise<void> {
    if (env.RUN_ENV !== 'staging') return Promise.resolve();
    return refreshKeys(env,'cron',Math.floor(Date.now()/1000));
  },
  async fetch(request: Request, env: Env, ctx?: Background): Promise<Response> {
    fillStagingKeys(request,env,ctx);
    let response: Response;
    let connectAllowed = false;
    let htmlDocument = false;
    try {
      response = await route(request, requestEnv(env,ctx));
      htmlDocument = response.ok && (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() === 'text/html';
      if ((response.headers.get('content-type') ?? '').toLowerCase().includes('text/html') && new URL(request.url).pathname !== '/update/') connectAllowed = await serialSession(request, env);
    } catch {
      // An unexpected error still gets the security headers and no detail.
      response = json(500, { error: 'internal_error' });
    }
    // Only successful HTML can gain the open update-page exception. Other production pages need run.connect.
    let serialGranted = false;
    try {
      serialGranted = grantsSerial(env.RUN_ENV, new URL(request.url), connectAllowed, htmlDocument);
    } catch {
      serialGranted = false;
    }
    const wrapped = withSecurityHeaders(response, securityHeadersFor(serialGranted));
    if ((wrapped.headers.get('content-type') ?? '').toLowerCase().includes('text/html') || request.headers.get('sec-fetch-dest') === 'document') {
      wrapped.headers.set('cache-control', 'no-store');
      wrapped.headers.append('vary', 'Cookie');
    }
    return wrapped;
  },
};
