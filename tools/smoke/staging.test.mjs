import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SECURITY_HEADERS } from '../../workers/run/src/headers.ts';
import { smoke } from './staging.mjs';

const run = 'http://127.0.0.1:17666';
const accounts = 'http://127.0.0.1:17667';
const asset = '/assets/workspace-abcdef12.js';
const association = '/.well-known/apple-app-site-association';
const key = { kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig', kid: 'a'.repeat(43), x: 'b'.repeat(43), y: 'c'.repeat(43) };
function fixture(edit = () => {}) {
  const seen = [];
  const get = async (url, options) => {
    const { origin, pathname } = new URL(url);
    seen.push([origin, pathname, options]);
    const ac = origin === accounts || origin === 'https://staging.accounts.synthetos.com';
    const login = pathname === '/login';
    const headers = new Headers(SECURITY_HEADERS);
    headers.set('cache-control', 'no-store');
    if (ac) {
      headers.set('content-security-policy', "default-src 'none'; script-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'self'; form-action 'self'" + (login ? ' https://github.com' : ''));
      headers.set('permissions-policy', "serial=(), usb=(), hid=(), bluetooth=(), camera=(), microphone=(), geolocation=(), payment=()");
    }
    const r = { headers, status: 200 };
    if (pathname === '/' && ac) {
      r.status = 303;
      headers.set('location', '/login');
    } else if (pathname === '/' || login) {
      headers.set('content-type', 'text/html');
      if (login) headers.set('referrer-policy', 'same-origin');
      else headers.set('vary', 'Cookie');
      r.body = login ? '<form method="post" action="/login"></form>' : `<script type="module" src="${asset}"></script>`;
    } else if (pathname === asset) {
      headers.set('content-type', 'text/javascript');
      headers.set('cache-control', 'public, max-age=31536000, immutable');
      r.body = 'export {}';
    } else {
      headers.set('content-type', 'application/json');
      r.body = JSON.stringify({
        '/api/health': { status: 'ok', service: 'run', version: '0.1', env: 'staging' },
        '/api/session': { account: null, signIn: origin !== run },
        [association]: { applinks: { details: [{ appIDs: ['YJ6Y72HALX.com.synthetos.pendant.staging'], components: [{ '/': '/p/' }] }] }, webcredentials: { apps: ['YJ6Y72HALX.com.synthetos.pendant.staging'] } },
        '/jwks': { keys: [key] },
      }[pathname]);
    }
    edit(pathname, r, ac);
    return new Response(r.body, r);
  };
  return { get, seen };
}

test('seven independent public GETs, manual redirects and no cookie jar', async () => {
  const f = fixture();
  assert.deepEqual(await smoke(run, accounts, f.get), []);
  assert.deepEqual(f.seen.map(([host, path]) => host + path).sort(),
    [run+'/',run+'/api/health',run+'/api/session',run+asset,accounts+'/',accounts+'/login',accounts+'/jwks'].sort());
  for (const [, , options] of f.seen) {
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers, undefined);
    assert.ok(options.signal);
  }
});

test('staging defaults to its paired Accounts host and requires sign-in availability', async () => {
  const f = fixture();
  const base = 'https://staging.run.synthetos.com';
  assert.deepEqual(await smoke(base, undefined, f.get), []);
  assert.ok(f.seen.some(([host]) => host === 'https://staging.accounts.synthetos.com'));
  assert.ok(f.seen.some(([host, path]) => host === base && path === association));
  const down = fixture((path, r) => { if (path === '/api/session') r.body = '{"account":null,"signIn":false}'; });
  assert.ok((await smoke(base, undefined, down.get)).length);
});

test('staging requires just the approved iPhone association without redirects', async () => {
  for (const edit of [
    r => { r.status = 302; },
    r => { r.body = r.body.replace('.staging', ''); },
    r => { r.body = r.body.replace(']}', ',"unexpected"]}'); },
    r => { r.body = r.body.replace('webcredentials', 'applinks'); },
    r => { r.headers.set('content-type', 'text/html'); },
  ]) {
    const f = fixture((path, r) => { if (path === association) edit(r); });
    const errors = await smoke('https://staging.run.synthetos.com', undefined, f.get);
    assert.ok(errors.some(error => error.includes(association)));
  }
});

for (const [name, path, edit] of [
  ['wrong env', '/api/health', r => { r.body = r.body.replace('staging','production'); }],
  ['account present', '/api/session', r => { r.body = '{"account":{},"signIn":true}'; }],
  ['missing CSP', '/login', r => r.headers.delete('content-security-policy')],
  ['weakened CSP', asset, r => r.headers.append('content-security-policy', "script-src *")],
  ['wrong serial grant', '/api/session', r => r.headers.set('permissions-policy','serial=(self)')],
  ['asset cache', asset, r => r.headers.set('cache-control','no-store')],
  ['empty asset', asset, r => { r.body = ''; }],
  ['unexpected redirect', '/', r => r.headers.set('location','https://outside.invalid/login')],
  ['bad MIME', '/jwks', r => r.headers.set('content-type','text/html')],
  ['missing keys', '/jwks', r => { r.body = '{"keys":[]}'; }],
  ['private material', '/jwks', r => { r.body = JSON.stringify({keys:[{...key,d:'PRIVATE'}]}); }],
  ['bad JSON', '/api/session', r => { r.body = 'PRIVATE'; }],
  ['status', '/login', r => { r.status = 503; }],
  ['cache leak', '/api/session', r => r.headers.set('cache-control','public')],
  ['timeout', '/login', () => { throw new Error('PRIVATE'); }],
]) {
  test(name, async () => {
    const f = fixture((p, r) => { if (p === path) edit(r); });
    const errors = await smoke(run, accounts, f.get);
    assert.ok(errors.length);
    assert.doesNotMatch(errors.join(' '), /PRIVATE/);
    assert.equal(f.seen.length, 7);
  });
}

test('never follows external or traversal asset references', async () => {
  for (const src of ['https://outside.invalid/a.js', '/assets/../login', '//outside.invalid/a.js']) {
    const f = fixture((p, r, ac) => { if (p === '/' && !ac) r.body = r.body.replace(asset, src); });
    assert.ok((await smoke(run, accounts, f.get)).length);
    assert.equal(f.seen.length, 6);
  }
});

test('no implicit remote requests from local mode or unapproved origins', async () => {
  const f = fixture();
  for (const base of [run, 'https://run.synthetos.com', run+'/login', 'http://user@localhost', run+'?token=x']) {
    await assert.rejects(smoke(base, undefined, f.get));
  }
  assert.equal(f.seen.length, 0);
});

test('both services are checked when the Run page is unavailable', async () => {
  const f = fixture((path, r, ac) => {
    if (!ac && path === '/') r.status = 503;
    if (path === '/jwks') r.body = JSON.stringify({ keys: [key, key] });
  });
  const errors = await smoke(run, accounts, f.get);
  assert.ok(errors.some(e => e.startsWith('Run /:')));
  assert.ok(errors.some(e => e.startsWith('Accounts /jwks:')));
  assert.equal(f.seen.length, 6);
});

test('wrong service pairs are rejected before any request', async () => {
  const f = fixture();
  await assert.rejects(smoke(run, 'https://staging.accounts.synthetos.com', f.get));
  await assert.rejects(smoke('https://staging.run.synthetos.com', accounts, f.get));
  assert.equal(f.seen.length, 0);
});
