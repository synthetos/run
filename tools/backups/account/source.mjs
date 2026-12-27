import { decompress } from '../../../workers/backup/src/archive.ts';
import { archiveKey, verifyChecksum } from '../../../workers/backup/src/format.ts';
import { migrations } from './database.mjs';
import { parse } from '../account-data.mjs';
import { requireOk, selectAccount, sha } from './verify.mjs';

export function validAlias(alias) {
  return typeof alias === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(alias);
}

export function request(alias, snapshot, ticket, now = Date.now()) {
  requireOk(validAlias(alias) && /^[A-Z]+-[0-9]{1,10}$/.test(ticket));
  const date = new Date(snapshot);
  requireOk(date.toISOString() === snapshot && snapshot.endsWith(':00.000Z'));
  requireOk(date <= now && now - date.getTime() < 7 * 86400000);
  return archiveKey('run', 'run-data-staging', 'staging', date);
}

// Only a restricted mirror, never the shared backup bucket.
export function reader(account, token, fetcher = fetch) {
  requireOk(/^[a-f0-9]{32}$/.test(account) && token);
  const base = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/r2/buckets/run-restore-source-staging/objects/';
  return async (key, limit) => {
    const result = await fetcher(base + encodeURIComponent(key), {
      headers: { authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(60000),
    });
    requireOk(result.status === 200);
    const chunks = [];
    let total = 0;
    for await (const chunk of result.body) {
      total += chunk.byteLength;
      requireOk(total <= limit);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  };
}

export async function load(entry, key, get) {
  const { sql, files, subject, control } = entry;
  requireOk(sql.key === key && sql.database === 'run-data-staging' && sql.status === 'ok' &&
    sql.consistency === 'single-batch' && sql.rows?.d1_migrations === migrations.length);
  requireOk(files.status === 'ok' && files.sourceComplete === true && files.backupComplete === true);
  requireOk(subject !== control && /^usr_[\w-]{1,100}$/.test(control));
  const compressed = await get(key, 17 * 1024 * 1024);
  requireOk(sha(compressed) === entry.digest);
  verifyChecksum(entry.digest, (await get(key + '.sha256', 256)).toString(), key.split('/').at(-1));
  const rows = parse(await decompress(compressed), sql.rows);
  requireOk(rows.account_storage.filter(r => r.user_id === control).length === 1);
  const data = selectAccount(rows, subject);
  requireOk(data.records.length && data.files.length);
  return { data, source: path => get('staging/files/' + path, 50 * 1024 * 1024) };
}
