import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request, reader, load } from '../account/source.mjs';
import { migrations } from '../account/database.mjs';
import { sha } from '../account/verify.mjs';
const snapshot = '2026-12-20T07:35:00.000Z';
const now = Date.parse(snapshot);
const key = request('demo', snapshot, 'OPS-1', now);

test('staging-only archive scope rejects paths, expiry and incomplete evidence before download', async () => {
  assert.equal(key, 'staging/run/run-data-staging/2026-12-20/run-data-staging-2026-12-20T0735Z.sql.gz');
  assert.throws(() => request('../demo', snapshot, 'OPS-1', now));
  assert.throws(() => request('demo', snapshot, 'OPS-1', now + 7 * 86400000));
  const entry = { subject: 'usr_a', control: 'usr_b', digest: sha('archive'),
    sql: { key, database: 'run-data-staging', consistency: 'single-batch', status: 'ok', rows: { d1_migrations: migrations.length } },
    files: { status: 'ok', sourceComplete: true, backupComplete: true } };
  let calls = 0;
  const get = () => { calls++; return Buffer.from('archive'); };
  await assert.rejects(load({ ...entry, control: 'usr_a' }, key, get));
  await assert.rejects(load({ ...entry, files: {} }, key, get));
  await assert.rejects(load({ ...entry, sql: { ...entry.sql, consistency: 'paged-rowid-not-atomic' } }, key, get));
  const stale = { ...entry.sql, rows: { d1_migrations: migrations.length - 1 } };
  await assert.rejects(load({ ...entry, sql: stale }, key, get));
  assert.equal(calls, 0);
  await assert.rejects(load(entry, key, get));
  assert.equal(calls, 2);
});

test('mirror path is fixed, downloads are bounded and redirects disabled', async () => {
  const get = reader('a'.repeat(32), 'test', (url, options) => {
    assert.ok(url.endsWith('/run-restore-source-staging/objects/' + encodeURIComponent(key)));
    assert.equal(options.redirect, 'error');
    return new Response('abc');
  });
  assert.equal((await get(key, 3)).toString(), 'abc');
  await assert.rejects(get(key, 2));
});
