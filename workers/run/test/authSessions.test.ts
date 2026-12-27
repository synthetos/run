import { expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { authEnv } from './authHarness.ts';

it.each([
  ['production', 'https://accounts.synthetos.com/account'],
  ['staging', 'https://staging.accounts.synthetos.com/account'],
] as const)('opens the %s Accounts dashboard without forwarding parameters', async (environment, destination) => {
  const { origin, env } = authEnv(environment, () => 2_000_000_000);
  const response = await route(new Request(`${origin}/auth/sessions?return_to=/projects&shared=1`), env);
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe(destination);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.has('set-cookie')).toBe(false);
});

it('requires GET and a configured Accounts host', async () => {
  const { origin, env } = authEnv('staging', () => 2_000_000_000);
  const url = `${origin}/auth/sessions`;
  const post = await route(new Request(url, { method: 'POST' }), env);
  expect(post.status).toBe(405);
  expect(post.headers.get('allow')).toBe('GET');
  const off = await route(new Request(url), { ...env, RUN_ENV: 'development' });
  expect(off.status).toBe(404);
  expect(off.headers.has('location')).toBe(false);
});
