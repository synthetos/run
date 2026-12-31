import { expect, it, vi } from 'vitest';
import worker from '../src/index.ts';

const path = '/.well-known/apple-app-site-association';
const host = 'https://staging.run.synthetos.com';
const env = { RUN_ENV: 'staging', ASSETS: { fetch: vi.fn(async () => new Response('shell')) } };

it('associates only the staging iPhone callback with the staging app', async () => {
  const response = await worker.fetch(new Request(host + path), env);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('application/json');
  expect(await response.json()).toEqual({
    applinks: { details: [{ appIDs: ['YJ6Y72HALX.com.synthetos.pendant.staging'], components: [{ '/': '/p/' }] }] },
    webcredentials: { apps: ['YJ6Y72HALX.com.synthetos.pendant.staging'] },
  });
});

it.each([
  ['staging', 'https://run.synthetos.com'], ['staging', 'http://staging.run.synthetos.com'],
  ['staging', host + ':444'],
])('does not publish the association on %s %s', async (RUN_ENV, origin) => {
  expect((await worker.fetch(new Request(origin + path), { ...env, RUN_ENV })).status).toBe(404);
});

it.each(['production', 'development'])('leaves the association path to assets in %s', async RUN_ENV => {
  const fetch = vi.fn(async () => new Response('ordinary missing page', {status:404}));
  for (const origin of [host, 'https://run.synthetos.com']) {
    const response = await worker.fetch(new Request(origin + path), {RUN_ENV, ASSETS:{fetch}});
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('ordinary missing page');
  }
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each(['ios', 'android'])('never handles the phone callback for %s', async (platform) => {
  const response = await worker.fetch(new Request(host + '/auth/pendant/' + platform + '?code=example'), env);
  expect(response.status).toBe(404);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(await response.text()).toBe('');
  expect(env.ASSETS.fetch).not.toHaveBeenCalled();
});

const android = '/.well-known/assetlinks.json';

it('limits the staging Android association to the callback and pairing page', async () => {
  const response = await worker.fetch(new Request(host + android), env);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('application/json');
  expect(await response.json()).toEqual([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app', package_name: 'com.synthetos.pendant.staging',
      sha256_cert_fingerprints: ['E9:DD:8B:29:A3:EB:57:F2:8F:00:94:DF:B1:81:78:8F:A9:94:ED:85:AF:44:E7:37:3A:71:10:F8:C8:F3:7D:24'],
    },
    relation_extensions: {
      'delegate_permission/common.handle_all_urls': {
        dynamic_app_link_components: [{ '/': '/auth/pendant/android' }, { '/': '/p/' }, { '/': '*', exclude: true }],
      },
    },
  }]);
  const head = await worker.fetch(new Request(host + android, {method: 'HEAD'}), env);
  expect(head.status).toBe(200);
  expect(await head.text()).toBe('');
});

it.each([
  ['production', host], ['production', 'https://run.synthetos.com'], ['development', host],
  ['staging', 'https://run.synthetos.com'], ['staging', 'http://staging.run.synthetos.com'],
  ['staging', host + ':444'],
])('never serves Android links or the shell on %s %s', async (RUN_ENV, origin) => {
  expect((await worker.fetch(new Request(origin + android), {...env, RUN_ENV})).status).toBe(404);
});
