import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { main } from '../account/cli.mjs';
import { staging } from '../account/staging.mjs';
import { request } from '../account/source.mjs';
import { tables } from '../account-data.mjs';

const id = '11111111-1111-1111-1111-111111111111';
const api = async () => ({ result: [{ name: 'run-data-staging', uuid: id }] });
function fixture(t) {
  const root = mkdtempSync(fileURLToPath(new URL('./.restore-', import.meta.url)));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const snapshot = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString();
  const entry = { alias: 'demo', ticket: 'OPS-1', subject: 'usr_a', control: 'usr_b', digest: 'a'.repeat(64),
    sql: { key: request('demo', snapshot, 'OPS-1') } };
  return {
    ALIAS: entry.alias, SNAPSHOT: snapshot, TICKET: entry.ticket, RESTORE_CATALOG: JSON.stringify([entry]),
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_SHA: '1234',
    GITHUB_RUN_ID: '100', GITHUB_RUN_ATTEMPT: '1', GITHUB_OUTPUT: join(root, 'output'),
    GITHUB_STEP_SUMMARY: join(root, 'summary'), RUNNER_TEMP: root, STAGING_DATABASE_ID: id,
    CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), MIRROR_TOKEN: 'fake',
  };
}

test('staging refuses an unexpected database before starting the proxy', async t => {
  const env = { ...fixture(t), STAGING_DATABASE_ID: '22222222-2222-2222-2222-222222222222' };
  const proxy = t.mock.fn();
  await assert.rejects(staging(env, () => {}, api, proxy), /Restore check failed/);
  assert.equal(proxy.mock.callCount(), 0);
});

test('only fixed staging bindings reach the remote proxy, disposed on failure', async t => {
  const env = fixture(t);
  let path;
  const dispose = t.mock.fn();
  const proxy = async options => {
    path = options.configPath;
    assert.equal(options.remoteBindings, true);
    const config = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual(config, {
      name: 'restore-one-staging', account_id: env.CLOUDFLARE_ACCOUNT_ID, compatibility_date: '2026-10-01',
      workers_dev: false, preview_urls: false, routes: [],
      d1_databases: [{ binding: 'DB', remote: true, database_id: id, database_name: 'run-data-staging' }],
      r2_buckets: [{ binding: 'FILES', remote: true, bucket_name: 'run-files-staging' }],
    });
    return { env: { DB: 'db', FILES: 'bucket' }, dispose };
  };
  await assert.rejects(staging(env, target => {
    assert.deepEqual(target, { db: 'db', bucket: 'bucket' });
    throw Error('fixture stopped');
  }, api, proxy), /fixture stopped/);
  assert.equal(dispose.mock.callCount(), 1);
  assert.equal(existsSync(path), false);
});

test('only dispatches from main can even produce a plan', async t => {
  const env = fixture(t);
  await assert.rejects(main({ ...env, GITHUB_REF: 'refs/heads/topic' }, 'plan'));
  await assert.rejects(main({ ...env, GITHUB_EVENT_NAME: 'push' }, 'plan'));
  assert.equal(existsSync(env.GITHUB_STEP_SUMMARY), false);
  await main(env, 'plan');
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /Staging only/);
});

test('catalog evidence is required before reading any private bytes', async t => {
  const env = fixture(t);
  const get = t.mock.fn(() => { throw Error('unexpected download'); });
  for (const catalog of ['[]', env.RESTORE_CATALOG, undefined]) {
    await assert.rejects(main({ ...env, RESTORE_CATALOG: catalog }, 'preview', { reader: () => get }));
  }
  assert.equal(get.mock.callCount(), 0);
  assert.equal(existsSync(env.GITHUB_OUTPUT), false);
});

test('the exact verified receipt must match before opening staging', async t => {
  const env = fixture(t);
  const data = Object.fromEntries(tables.map(name => [name, []]));
  const services = {
    load: async () => ({ data }), isolated: t.mock.fn(), staging: t.mock.fn(),
  };
  await main(env, 'preview', services);
  const receipt = readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('=')[1];
  assert.match(receipt, /^[a-f0-9]{64}$/);
  assert.equal(services.isolated.mock.callCount(), 1);
  await assert.rejects(main({ ...env, APPROVED_RECEIPT: 'wrong' }, 'promote', services));
  await assert.rejects(main({ ...env, APPROVED_RECEIPT: receipt, GITHUB_RUN_ATTEMPT: '2' }, 'promote', services));
  assert.equal(services.staging.mock.callCount(), 0);
  await main({ ...env, APPROVED_RECEIPT: receipt }, 'promote', services);
  assert.equal(services.staging.mock.callCount(), 1);
});
