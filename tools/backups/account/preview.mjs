import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';
import { initialize } from './database.mjs';

export async function isolated(wrangler, run) {
  const pinned = createRequire(realpathSync(wrangler));
  const { Miniflare, convertV4MiniflareOptions } = pinned('miniflare');
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: 'export default {fetch(){return new Response(null,{status:404})}}',
    compatibilityDate: '2026-10-01', d1Databases: { DB: 'preview' }, r2Buckets: { FILES: 'preview' },
  }));
  try {
    const db = await mf.getD1Database('DB');
    await initialize(db);
    return await run({ db, bucket: await mf.getR2Bucket('FILES') });
  } finally { await mf.dispose(); }
}
