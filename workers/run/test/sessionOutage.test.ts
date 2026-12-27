import { expect, it, vi } from 'vitest';
import { SESSION_COOKIE } from '../src/authCookies.ts';
import { route } from '../src/routes.ts';
import { authEnv } from './authHarness.ts';

it('distinguishes unavailable from missing, invalid, valid and expired sessions with at most one lookup', async () => {
  const h = authEnv('production', () => 2_000_000_000);
  const { token, session } = h.accounts.seedSession();
  const validate = vi.spyOn(h.accounts, 'validateSession');
  const read = async (value: string, calls: number) => {
    validate.mockClear();
    const result = await route(new Request(h.origin + '/api/session', { headers: { cookie: value } }), h.env);
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toContain('no-store');
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(validate).toHaveBeenCalledTimes(calls);
    return result.json();
  };
  const cookie = SESSION_COOKIE + '=' + token;
  const absent = { account: null, signIn: true };
  expect(await read('', 0)).toEqual(absent);
  expect(await read(SESSION_COOKIE + '=bad', 0)).toEqual(absent);
  expect(await read(cookie, 1)).toMatchObject({ account: { subject: session.sub } });
  validate.mockResolvedValueOnce({ ...session, absoluteExpiresAt: 1 });
  expect(await read(cookie, 1)).toEqual(absent);
  validate.mockRejectedValueOnce(new Error('offline'));
  expect(await read(cookie, 1)).toEqual({ ...absent, unavailable: true });
  h.accounts.revokeSession = async () => { throw new Error('offline'); };
  const out = await route(new Request(h.origin + '/auth/logout', { method: 'POST', headers: {
    cookie, origin: h.origin, 'x-synthetos-request': '1',
  } }), h.env);
  expect(out.status).toBe(503);
  expect(out.headers.get('set-cookie')).toContain('Max-Age=0');
  // The fake server still has the session. Reload with the expired cookie removed.
  expect(await h.accounts.validateSession(token)).not.toBeNull();
  expect(await read('', 0)).toEqual(absent);
});
