/** Data endpoints keep their own method, authentication and origin checks. */
import { withSecurityHeaders } from './headers.ts';
import { githubReleaseRoute } from './githubReleaseRoute.ts';
import { catalogRoute } from './catalogRoute.ts';
import { filesRoute } from './files.ts';
import { recordsRoute } from './records.ts';
import { avatarRoute, liveAvatarDeps, type AvatarDeps } from './avatarRoute.ts';
import { json, type Env } from './routes.ts';
import type { FirmwareProxyDeps } from './firmwareProxy.ts';
export function dataRoute(request: Request, context: {
  readonly pathname: string;
  readonly env: Env;
  readonly releases: FirmwareProxyDeps['releases'];
  /** Tests and the bench inject the avatar fetch and cache; the Worker uses the network and the Cache API. */
  readonly avatar?: AvatarDeps;
}): Promise<Response> | Response | null {
  const { pathname, env, releases } = context;
  if (pathname === '/api/firmware/releases') return githubReleaseRoute(request, releases).then(response => withSecurityHeaders(response));
  if (pathname === '/api/avatar') return avatarRoute(request, env, context.avatar ?? liveAvatarDeps(new URL(request.url).origin));
  if (pathname === '/api/catalog/tools') return catalogRoute(request);
  const handler = accountHandler(pathname);
  if (!handler) return null;
  if (env.PAUSE_ACCOUNT_WRITES === 'true' && ['POST', 'PUT', 'DELETE'].includes(request.method)) {
    return json(503, { error: 'writes_paused' }, { 'retry-after': '60' });
  }
  return handler(request, env);
}

function accountHandler(pathname: string) {
  if (pathname === '/api/records' || pathname.startsWith('/api/records/')) return recordsRoute;
  if (pathname === '/api/files' || pathname.startsWith('/api/files/')) return filesRoute;
  return null;
}
