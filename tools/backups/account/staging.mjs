import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { cloudflare, databaseId } from '../api.mjs';
import { requireOk } from './verify.mjs';

import { pinned } from './preview.mjs';

export async function staging(env, run, api, proxyFactory) {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, RUNNER_TEMP: root } = env;
  api ??= cloudflare(account, token, 'staging restore');
  const name = 'run-data-staging';
  const id = await databaseId(api, name);
  requireOk(id === env.STAGING_DATABASE_ID);
  const dir = mkdtempSync(join(root, 'restore-'));
  try {
    const configPath = join(dir, 'wrangler.json');
    writeFileSync(configPath, JSON.stringify({
      name: 'restore-one-staging', account_id: account, compatibility_date: '2026-10-01',
      workers_dev: false, preview_urls: false, routes: [],
      d1_databases: [{ binding: 'DB', remote: true, database_id: id, database_name: name }],
      r2_buckets: [{ binding: 'FILES', remote: true, bucket_name: 'run-files-staging' }],
    }), { mode: 0o600 });
    const getPlatformProxy = proxyFactory ?? createRequire(pinned)('wrangler').getPlatformProxy;
    const proxy = await getPlatformProxy({ configPath, remoteBindings: true, persist: false, envFiles: [] });
    try {
      await run({ db: proxy.env.DB, bucket: proxy.env.FILES });
    } finally { await proxy.dispose(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
