import { pathToFileURL } from 'node:url';
import { API_CACHE_CONTROL, HASHED_ASSET_CACHE_CONTROL, SECURITY_HEADERS, STAGING_HOST } from '../../workers/run/src/headers.ts';

const staging = 'https://' + STAGING_HOST;
const association = '/.well-known/apple-app-site-association';
const identity = 'https://staging.accounts.synthetos.com';
const usage = 'Usage: node tools/smoke/staging.mjs RUN_ORIGIN [ACCOUNTS_ORIGIN]';
const loopback = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/;
function origin(input) {
  if (typeof input !== 'string') throw new Error(usage);
  const base = input.replace(/\/$/, '');
  if (base !== staging && base !== identity && !loopback.test(base)) throw new Error(usage);
  if (!URL.canParse(base)) throw new Error(usage);
  return base;
}

function policies(accounts, login) {
  if (!accounts) return SECURITY_HEADERS;
  return {
    ...SECURITY_HEADERS,
    'permissions-policy': 'serial=(), usb=(), hid=(), bluetooth=(), camera=(), microphone=(), geolocation=(), payment=()',
    'referrer-policy': login ? 'same-origin' : 'no-referrer',
    'content-security-policy': "default-src 'none'; script-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'self'; form-action 'self'" + (login ? ' https://github.com' : ''),
  };
}

function checkHeaders(response, target, report) {
  const { accounts, path, asset } = target;
  const redirect = accounts && path === '/';
  const expected = redirect ? 303 : 200;
  if (response.status !== expected) report(`expected ${expected}, received ${response.status}`);
  const headers = response.headers;
  const required = {
    ...policies(accounts, path === '/login'),
    'cache-control': asset ? HASHED_ASSET_CACHE_CONTROL : API_CACHE_CONTROL,
  };
  for (const [name, value] of Object.entries(required)) {
    if (headers.get(name) !== value) report('unexpected or missing ' + name);
  }
  if (redirect) {
    const location = headers.get('location');
    if (location !== '/login' && location !== target.base + '/login') report('expected redirect to /login');
    return;
  }
  checkContent(headers, path, asset, report);
}

function checkContent(headers, path, asset, report) {
  if (path === '/' && !headers.get('vary')?.split(',').some(v => v.trim().toLowerCase() === 'cookie')) report('missing Vary: Cookie');
  const type = headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const types = asset ? ['application/javascript', 'text/javascript'] :
    path === '/' || path === '/login' ? ['text/html'] : ['application/json'];
  if (!types.includes(type)) report('unexpected content-type');
}

function publicKeys(data) {
  const keys = data?.keys;
  const encoded = value => typeof value === 'string' && /^[\w-]{43}$/.test(value);
  return Array.isArray(keys) && keys.length > 0 && keys.every(k =>
    k?.kty === 'EC' && k.crv === 'P-256' && k.alg === 'ES256' && k.use === 'sig' &&
    encoded(k.kid) && encoded(k.x) && encoded(k.y) && !('d' in k)) &&
    new Set(keys.map(k => k.kid)).size === keys.length;
}

function checkIdentity(path, data, report) {
  if (path !== association) {
    if (!publicKeys(data)) report('expected public ES256 signing keys with distinct IDs');
    return;
  }
  const apps = ['YJ6Y72HALX.com.synthetos.pendant.staging'];
  const expected = {
    applinks: { details: [{ appIDs: apps, components: [{ '/': '/p/' }] }] },
    webcredentials: { apps },
  };
  if (JSON.stringify(data) !== JSON.stringify(expected)) report('unexpected iPhone association');
}

function checkJson({ path, base }, data, report) {
  if (path === '/api/health') {
    if (data?.service !== 'run' || data.status !== 'ok' || data.env !== 'staging' ||
      typeof data.version !== 'string' || !data.version.trim()) report('expected healthy Run staging');
  } else if (path === '/api/session') {
    if (data?.account !== null || typeof data.signIn !== 'boolean' || (base === staging && !data.signIn)) {
      report('expected signed-out session with correct sign-in availability');
    }
  } else checkIdentity(path, data, report);
}

// Never resolve arbitrary links, follow a redirect, or print returned content.
function entryScript(html) {
  for (const [tag] of html.matchAll(/<script\s[^>]*>/gi)) {
    const match = /\ssrc=["'](\/assets\/[\w.-]+-[\w-]{6,}\.js)["']/.exec(tag);
    if (match) return match[1];
  }
}

export async function smoke(runUrl, accountsUrl, get = fetch) {
  const run = origin(runUrl);
  const accounts = origin(accountsUrl ?? (run === staging ? identity : undefined));
  if (!(run === staging && accounts === identity) && !(loopback.test(run) && loopback.test(accounts))) throw new Error(usage);
  const errors = [];
  async function check(target) {
    const { base, path, asset } = target;
    const report = message => errors.push(`${target.accounts ? 'Accounts' : 'Run'} ${asset ? 'asset' : path}: ${message}`);
    try {
      const response = await get(base + path, {
        method: 'GET', credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(10000),
      });
      checkHeaders(response, target, report);
      if (response.status !== 200) {
        await response.body?.cancel();
        return;
      }
      if (asset) {
        if (!(await response.arrayBuffer()).byteLength) report('empty script');
      } else if (path === '/') {
        const script = entryScript(await response.text());
        if (script) await check({ base, path: script, asset: true });
        else report('missing same-origin hashed script');
      } else if (path === '/login') {
        if (!/<form\s[^>]*action=["']\/login["']/.test(await response.text())) report('missing login form');
      } else {
        checkJson(target, await response.json(), report);
      }
    } catch {
      report('request failed, timed out or returned unreadable content');
    }
  }
  for (const path of ['/', '/api/health', '/api/session']) await check({ base: run, path });
  if (run === staging) await check({ base: run, path: association });
  for (const path of ['/', '/login', '/jwks']) await check({ base: accounts, accounts: true, path });
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length > 4) throw new Error(usage);
    const errors = await smoke(process.argv[2], process.argv[3]);
    if (errors.length) {
      for (const error of errors) console.error(error);
      process.exitCode = 1;
    } else console.log('Passed all signed-out Run and Accounts checks.');
  } catch {
    console.error(usage);
    process.exitCode = 2;
  }
}
