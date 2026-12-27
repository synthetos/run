import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { main } from '../account/cli.mjs';
import { staging } from '../account/staging.mjs';
import { fixture, id } from './restore-fixture.mjs';
import { tables } from '../account-data.mjs';

const api = async () => ({ result: [{ name: 'run-data-staging', uuid: id }] });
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
  assert.equal(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), 'Restore failed: DISPATCH (demo).\n'.repeat(2));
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

test('the CLI runs through a symlink and fails closed on an invalid dispatch', t => {
  const env = fixture(t);
  const link = join(env.RUNNER_TEMP, 'linked-cli.mjs');
  symlinkSync(fileURLToPath(new URL('../account/cli.mjs', import.meta.url)), link);
  const run = (mode, values) => spawnSync(process.execPath, [link, mode], { env: values, encoding: 'utf8' });
  const refused = run('promote', { ...env, GITHUB_REF: 'refs/heads/topic' });
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout + refused.stderr, '');
  assert.equal(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), 'Restore failed: DISPATCH (demo).\n');
  assert.equal(run('plan', env).status, 0);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /Staging only/);
});

function emptyData() {
  return Object.fromEntries(tables.map(name => [name, []]));
}

test('exactly one alias, ticket and snapshot match is required before loading', async t => {
  const env = fixture(t);
  const [entry] = JSON.parse(env.RESTORE_CATALOG);
  const load = t.mock.fn(async () => ({ data: emptyData() }));
  for (const entries of [[entry, entry], [{ ...entry, ticket: 'OPS-2' }],
    [{ ...entry, alias: 'other' }], [{ ...entry, sql: { key: 'other' } }]]) {
    await assert.rejects(main({ ...env, RESTORE_CATALOG: JSON.stringify(entries) }, 'preview', { load, isolated: async () => {} }));
  }
  assert.equal(load.mock.callCount(), 0);
  assert.equal(existsSync(env.GITHUB_OUTPUT), false);
});

test('receipt binds control, selected rows, compressed digest and commit independently', async t => {
  const env = fixture(t);
  const [entry] = JSON.parse(env.RESTORE_CATALOG);
  async function receipt(changes = {}, data = emptyData(), commit = env.GITHUB_SHA) {
    const run = { ...env, GITHUB_SHA: commit, RESTORE_CATALOG: JSON.stringify([{ ...entry, ...changes }]) };
    await main(run, 'preview', { load: async () => ({ data }), isolated: async () => {} });
    return readFileSync(run.GITHUB_OUTPUT, 'utf8').trim().split('\n').at(-1).split('=')[1];
  }
  const original = await receipt();
  assert.equal(await receipt(), original);
  const changed = emptyData();
  changed.records.push({ user_id: 'usr_a', id: 'one' });
  assert.notEqual(await receipt({ control: 'usr_c' }), original);
  assert.notEqual(await receipt({}, changed), original);
  assert.notEqual(await receipt({ digest: 'b'.repeat(64) }), original);
  assert.notEqual(await receipt({}, emptyData(), '9999'), original);
});

test('failure summaries name only the check and a validated alias', async t => {
  const fail = () => { throw Error('private-id secret-token'); };
  for (const [code, patch, deps] of [
    ['CATALOG', { RESTORE_CATALOG: '[]' }, {}],
    ['ARCHIVE', {}, { load: fail }],
    ['PREVIEW:SETUP', {}, { isolated: fail }],
    ['RECEIPT', { APPROVED_RECEIPT: 'wrong' }, {}],
  ]) {
    const env = { ...fixture(t), ...patch };
    await assert.rejects(main(env, 'promote', { load: async () => ({ data: emptyData() }), isolated: async () => {}, ...deps }));
    assert.equal(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), 'Restore failed: ' + code + ' (demo).\n');
  }
  const env = { ...fixture(t), ALIAS: 'private\n### untrusted' };
  await assert.rejects(main(env, 'plan'));
  assert.equal(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), 'Restore failed: INPUT.\n');
});

test('a bad snapshot reports the fixed account check without exposing row contents', async t => {
  const env = fixture(t);
  const data = emptyData();
  data.account_storage.push({ user_id: 'private-id' });
  await assert.rejects(main(env, 'preview', {
    load: async () => ({ data }),
    isolated: async (_, run) => run({}),
  }));
  assert.equal(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), 'Restore failed: PREVIEW:ACCOUNT (demo).\n');
});

test('a missing summary path deliberately refuses even a valid dispatch without writing', async t => {
  const env = fixture(t);
  delete env.GITHUB_STEP_SUMMARY;
  await assert.rejects(main(env, 'plan'), /Missing step summary path/);
  const entry = fileURLToPath(new URL('../account/cli.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [entry, 'plan'], { cwd: env.RUNNER_TEMP, env: {}, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout + result.stderr, '');
  assert.deepEqual(readdirSync(env.RUNNER_TEMP), []);
});

test('import does not require an existing argv path', () => {
  const url = new URL('../account/cli.mjs', import.meta.url).href;
  const script = "process.argv[1] = 'no-such-entry.mjs'; await import(" + JSON.stringify(url) + ')';
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: {}, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
