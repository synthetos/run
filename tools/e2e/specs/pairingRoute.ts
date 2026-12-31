import type { BrowserContext } from '@playwright/test';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { FAKE_SERIAL_SITE, REPO_ROOT } from '../src/served.ts';

/** An account that may pair phones, served entirely from the local fake-serial build on the staging origin. */
export async function localPairing(context: BrowserContext, baseURL: string | undefined) {
  const account = { subject: 'usr_alice', canConnect: true, display: '@alice' };
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === '/api/session') return route.fulfill({ json: { account, signIn: true, pendantV2: true } });
    if (url.pathname === '/api/identity') return route.fulfill({ json: { identity: { ...account, provider: 'run-session' } } });
    const file = join(REPO_ROOT, FAKE_SERIAL_SITE, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return route.fulfill({ status: 404, body: '' });
    if (url.pathname.includes('/pair.worker-')) {
      const body = "globalThis.WebSocket = class { protocol='run-pendant.v2'; " +
        "constructor(){setTimeout(()=>this.onopen(),5)} close(){} };\n" + readFileSync(file, 'utf8');
      return route.fulfill({ body, contentType: 'text/javascript' });
    }
    return route.fulfill({ path: file });
  });
}
