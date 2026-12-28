import { test } from 'node:test';
import assert from 'node:assert/strict';
import { databaseId } from '../api.mjs';
import { workerConfig } from '../worker-config.mjs';

const source = 'aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb';
const scratch = 'cccccccc-4444-5555-6666-dddddddddddd';
const name = 'run-auth';
const row = { name, uuid: source };

test('checks every page for ambiguous names and accepts a match on the last page', async () => {
  const calls = [];
  const api = async path => {
    calls.push(path);
    return { result: calls.length === 1 ? [{ ...row, name: 'other' }] : [row], result_info: { total_pages: 2 } };
  };
  assert.equal(await databaseId(api, name), source);
  assert.deepEqual(calls, ['d1/database?per_page=100&page=1', 'd1/database?per_page=100&page=2']);
  const repeated = async () => ({ result: [row], result_info: { total_pages: 2 } });
  await assert.rejects(databaseId(repeated, name), /Ambiguous database name/);
});

test('validates database names, returned ids, lists and page counts', async () => {
  await assert.rejects(databaseId(null, 'X'), /Invalid database name/);
  await assert.rejects(databaseId(async () => ({}), name), /Invalid D1 list/);
  for (const pages of [0, 1.5, 10001]) {
    const api = async () => ({ result: [], result_info: { total_pages: pages } });
    await assert.rejects(databaseId(api, name), /Invalid D1 pagination/);
  }
  const bad = async () => ({ result: [{ name, uuid: 'not-an-id' }] });
  await assert.rejects(databaseId(bad, name, false, true), /missing or invalid/);
});

test('absence can be required, allowed or followed by a single create', async () => {
  const calls = [];
  const api = async (...args) => {
    calls.push(args);
    return { result: args.length === 1 ? [] : row };
  };
  await assert.rejects(databaseId(api, name), /missing or invalid/);
  assert.equal(await databaseId(api, name, false, true), null);
  assert.equal(await databaseId(api, name, true, true), source);
  assert.deepEqual(calls.slice(3), [['d1/database', 'POST', { name }]]);
});

test('builds staging and production bindings in order with optional data and account', () => {
  const account = 'a'.repeat(32);
  const staging = workerConfig('staging', source, scratch, account);
  assert.equal(staging.name, 'run-backup-staging');
  assert.equal(staging.account_id, account);
  assert.deepEqual(staging.triggers.crons, ['35 7 * * *']);
  assert.deepEqual(staging.d1_databases, [
    { binding: 'SOURCE', database_name: 'run-auth-staging', database_id: source },
    { binding: 'SCRATCH', database_name: 'restore-test-run-staging', database_id: scratch },
  ]);
  const production = workerConfig('production', { SOURCE: source, SOURCE_DATA: 'SOURCE_DATABASE_ID' }, 'SCRATCH_DATABASE_ID');
  assert.equal('account_id' in production, false);
  assert.deepEqual(production.triggers.crons, ['50 7 * * *']);
  assert.deepEqual(production.d1_databases.map(d => d.database_name), ['run-auth', 'run-data', 'restore-test-run']);
});

test('checks environment, ids, account and scratch isolation in order', () => {
  assert.throws(() => workerConfig('dev', '', ''), /Invalid backup environment/);
  assert.throws(() => workerConfig('staging', '', '', 'bad'), /Invalid D1 binding id/);
  assert.throws(() => workerConfig('staging', source, source, 'bad'), /Invalid account/);
  assert.throws(() => workerConfig('staging', { SOURCE: source, SOURCE_DATA: scratch }, scratch), /Source and scratch must differ/);
});
