import { expect, it, vi } from 'vitest';
import worker from '../src/index.ts';

const path = '/.well-known/apple-app-site-association';
const host = 'https://staging.run.synthetos.com';
const env = { RUN_ENV: 'staging', ASSETS: { fetch: vi.fn(async () => new Response('shell')) } };

it('associates only the staging iPhone callback with the staging app', async () => {
  const response = await worker.fetch(new Request(host + path), env);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('application/json');
  expect(await response.json()).toEqual({ webcredentials: { apps: ['YJ6Y72HALX.com.synthetos.pendant.staging'] }, applinks: { details: [{
    appIDs: ['YJ6Y72HALX.com.synthetos.pendant.staging'], components: [{ '/': '/auth/pendant/ios' }],
  }] } });
});

it.each([
  ['production', host], ['production', 'https://run.synthetos.com'],
  ['staging', 'https://run.synthetos.com'], ['staging', 'http://staging.run.synthetos.com'],
  ['staging', host + ':444'],
])('does not publish the association on %s %s', async (RUN_ENV, origin) => {
  expect((await worker.fetch(new Request(origin + path), { ...env, RUN_ENV })).status).toBe(404);
});

it.each(['ios', 'android'])('never handles the phone callback for %s', async (platform) => {
  const response = await worker.fetch(new Request(host + '/auth/pendant/' + platform + '?code=example'), env);
  expect(response.status).toBe(404);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(await response.text()).toBe('');
  expect(env.ASSETS.fetch).not.toHaveBeenCalled();
});
