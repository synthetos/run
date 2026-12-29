import { expect, it } from 'vitest';
import { SESSION_COOKIE } from '../src/authCookies.ts';
import worker from '../src/index.ts';
import { route } from '../src/routes.ts';
import { authEnv, cookieValue, loginCookieName, setCookie } from './authHarness.ts';

function retryLink(body: string): string {
  const href = /<a [^>]*href="([^"]+)"[^>]*>Try again<\/a>/.exec(body)?.[1];
  expect(href).toBeDefined();
  return (href ?? '').replaceAll('&amp;', '&');
}

it.each(['success', 'retry'])('keeps both tabs’ destinations and shared choices on %s', async kind => {
  const clock = () => 2_000_000_000;
  const { origin, env, accounts } = authEnv('staging', clock);
  const jar = new Map<string, string>();
  async function visit(path: string) {
    const cookie = [...jar.values()].join('; ');
    const res = await route(new Request(origin + path, { headers: { cookie } }), env, undefined, clock);
    for (const header of res.headers.getSetCookie()) {
      const pair = header.split(';')[0] ?? '';
      const name = pair.split('=')[0] ?? '';
      if (header.includes('Max-Age=0')) jar.delete(name);
      else jar.set(name, pair);
    }
    return res;
  }
  async function start(path: string) {
    const location = (await visit(path)).headers.get('location') ?? '';
    const state = new URL(location).searchParams.get('state');
    return (cancel = false) => visit('/auth/callback?state=' + state + (cancel ? '&error=access_denied' : '&code=' + accounts.authorize(location)));
  }
  let first = await start('/auth/login?return_to=/library&shared=1');
  const second = await start('/auth/login?return_to=/projects');
  if (kind === 'retry') first = await start(retryLink(await (await first(true)).text()));
  const a = await first();
  expect(a.headers.get('location')).toBe('/library');
  expect(setCookie(a, SESSION_COOKIE)).toMatch(/SameSite=Lax$/);
  const b = await second();
  expect(b.headers.get('location')).toBe('/projects');
  expect(setCookie(b, SESSION_COOKIE)).toContain('Max-Age=');
  expect([...jar.keys()]).toEqual([SESSION_COOKIE]);
});

function browser() {
  let now = 2_000_000_000;
  const clock = () => now;
  const { origin, env, accounts } = authEnv('staging', clock);
  async function start(path: string) {
    const login = await route(new Request(origin + path), env, undefined, clock);
    expect(login.status).toBe(302);
    const location = login.headers.get('location') ?? '';
    const state = new URL(location).searchParams.get('state') ?? '';
    const nonce = cookieValue(setCookie(login, loginCookieName(state)));
    const callback = (params: string) => route(new Request(origin + '/auth/callback?state=' + state + '&' + params, {
      headers: { cookie: loginCookieName(state) + '=' + nonce },
    }), env, undefined, clock);
    return { location, state, nonce, callback };
  }
  return { start, accounts, expire: () => { now += 601; } };
}

it('offers a primary retry link under the existing callback headers without scripts or forms', async () => {
  const { origin, env } = authEnv('staging', () => 2_000_000_000);
  const res = await worker.fetch(new Request(origin + '/auth/callback?state=STALE&code=SECRET&return_to=/untrusted'), env);
  expect(res.status).toBe(400);
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect(res.headers.get('content-security-policy')).toContain("form-action 'none'");
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  const html = await res.text();
  expect(retryLink(html)).toBe('/auth/login');
  expect(html).toContain('<link rel="stylesheet" href="/sign-in.css">');
  expect(html).toContain('<a class="retry" href="/auth/login">Try again</a>');
  expect(html).toContain('<a href="/">Back to Run</a>');
  expect(html.indexOf('Try again')).toBeLessThan(html.indexOf('Back to Run'));
  expect(html).not.toMatch(/STALE|SECRET|untrusted|<script|<style|<form|Go back to Run/);
});

it.each(['spent', 'expired'])('starts a fresh login when the callback is %s without replaying it', async (kind) => {
  const b = browser();
  const first = await b.start('/auth/login?return_to=/library');
  if (kind === 'spent') await first.callback('error=access_denied');
  else b.expire();
  const res = await first.callback('code=old-code');
  expect(res.status).toBe(400);
  expect(b.accounts.exchanges).toBe(0);
  const retry = await b.start(retryLink(await res.text()));
  expect(retry.state).not.toEqual(first.state);
  expect(retry.nonce).not.toEqual(first.nonce);
  const result = await retry.callback('code=' + b.accounts.authorize(retry.location));
  expect(result.status).toBe(303);
  expect(result.headers.get('location')).toBe('/');
});

it('retains only the stored destination and shared-computer choice after a matched sign-in fails', async () => {
  const b = browser();
  const first = await b.start('/auth/login?return_to=/library&shared=1');
  const res = await first.callback('error=access_denied&return_to=/unexpected');
  const html = await res.text();
  expect(html).not.toContain(first.state);
  expect(html).not.toContain(first.nonce);
  const retry = await b.start(retryLink(html));
  const result = await retry.callback('code=' + b.accounts.authorize(retry.location));
  expect(result.status).toBe(303);
  expect(result.headers.get('location')).toBe('/library');
  expect(setCookie(result, SESSION_COOKIE)).toMatch(/SameSite=Lax$/);
});
