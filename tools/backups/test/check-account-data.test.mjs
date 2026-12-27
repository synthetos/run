import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, unlinkSync, rmdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dumpDatabase } from '../../../workers/backup/src/dump.ts';
import { sha } from './files-fixture.mjs';

const hash = sha('abc'), token = 'a'.repeat(32);
const key = `u/usr_a/${hash}-${token}`;
const project = {
  files: [{ id: 'part', hash, size: 3 }], images: [], cover: null,
  setup: { machine: null, material: null, tools: [{ id: 'tool' }, { id: 'seed.t1' }] },
  jobs: [{ projectId: 'p', file: { projectId: 'p', fileId: 'part', hash, size: 3 },
    machine: null, setup: { tools: [], references: [] } }],
};

async function fixture(mutate = () => {}) {
  const db = new DatabaseSync(':memory:');
  try {
    const dir = new URL('../../../workers/run-data/migrations/', import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
    db.exec("INSERT INTO account_storage VALUES('usr_a',0,100000),('usr_b',0,100000)");
    db.prepare("INSERT INTO files VALUES('usr_a',?,3,'ready',?,1,'Run')").run(hash, token);
    const save = db.prepare("INSERT INTO record_revisions VALUES(?,?,?,1,NULL,?,?,?,'app',NULL,'Run',1)");
    for (const user of ['usr_a', 'usr_b']) save.run(user, 'tool', 'tool', '{}', sha('{}'), 2);
    const json = JSON.stringify(project);
    save.run('usr_a', 'project', 'p', json, sha(json), Buffer.byteLength(json));
    mutate(db);
    const prepare = sql => ({ all: () => ({ success: true, results: db.prepare(sql).all() }) });
    return (await dumpDatabase({ prepare, batch: statements => statements.map(s => s.all()) })).sql;
  } finally { db.close(); }
}

function run(input, manifest) {
  const dir = mkdtempSync(fileURLToPath(new URL('./.synthetic-', import.meta.url)));
  const sql = dir + '/dump.sql.gz', keys = dir + '/keys.json';
  writeFileSync(sql, gzipSync(input));
  writeFileSync(keys, JSON.stringify(manifest ?? []));
  try {
    const args = [fileURLToPath(new URL('../check-account-data.mjs', import.meta.url)), sql];
    if (manifest) args.push(keys);
    const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
    assert.equal(result.stderr, '', result.stderr);
    assert.deepEqual(readFileSync(sql), gzipSync(input));
    assert.equal(readFileSync(keys, 'utf8'), JSON.stringify(manifest ?? []));
    return { status: result.status, ...JSON.parse(result.stdout) };
  } finally {
    unlinkSync(keys);
    unlinkSync(sql);
    rmdirSync(dir);
  }
}

test('real dump with reused IDs and a seed reference passes, manifest coverage is explicit', async () => {
  const sql = await fixture();
  assert.deepEqual(run(sql, [key]), { status: 0, objectsChecked: true, findings: [] });
  assert.deepEqual(run(sql), { status: 0, objectsChecked: false, findings: [] });
});

test('bad head, orphaned revision and quota discrepancy are all reported', async () => {
  const result = run(await fixture(db => db.exec(`
    UPDATE records SET head_rev=2 WHERE kind='project';
    DELETE FROM records WHERE user_id='usr_a' AND kind='tool';
    UPDATE account_storage SET used_bytes=0 WHERE user_id='usr_b';`)));
  assert.equal(result.status, 1);
  const codes = result.findings.map(f => f.code);
  for (const code of ['missing-head', 'missing-record', 'cross-account', 'quota']) assert.ok(codes.includes(code), code);
});

test('a tool and matching file available only to another user cannot resolve a project', async () => {
  const result = run(await fixture(db => db.exec(`
    DELETE FROM records WHERE user_id='usr_a' AND kind='tool';
    DELETE FROM files;
    INSERT INTO files VALUES('usr_b','${hash}',3,'ready','${token}',1,'Run');`)));
  assert.equal(result.status, 1);
  const codes = result.findings.filter(f => f.table === 'records').map(f => f.code);
  for (const code of ['project-record', 'project-file', 'cross-account']) assert.ok(codes.includes(code), code);
});

test('manifest checks the full token and user in both directions', async () => {
  const result = run(await fixture(), [key.replace('usr_a', 'usr_b'), key.slice(0, -1) + 'b']);
  assert.equal(result.status, 1);
  assert.deepEqual(result.findings.map(f => f.code).sort(), ['cross-account', 'missing-object', 'orphan-object', 'orphan-object']);
});

test('SQL instructions outside the backup format are refused', async () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../check-account-data.mjs', import.meta.url)), '-'],
    { input: await fixture() + 'DELETE FROM records;', encoding: 'utf8' });
  assert.equal(r.status, 2);
});

test('a live project checks cover, images, job files, material and machine references', async () => {
  const content = JSON.stringify({ ...project, cover: 'gone', images: [{ id: 'photo', hash, size: 9 }],
    setup: { ...project.setup, material: { id: 'gone' } },
    jobs: [{ ...project.jobs[0], machine: { id: 'gone' }, file: { fileId: 'missing', hash } }] });
  const sql = await fixture(db => db.prepare(
    "INSERT INTO record_revisions VALUES('usr_a','project','p',2,1,?,?,?,'app',NULL,'Run',2)"
  ).run(content, sha(content), Buffer.byteLength(content)));
  assert.deepEqual(run(sql).findings.map(f => f.code).sort(),
    ['job-file', 'project-cover', 'project-file', 'project-record', 'project-record']);
});

test('archived projects may release bytes but history still consumes quota', async () => {
  const sql = await fixture(db => db.exec("UPDATE records SET archived_at=2 WHERE kind='project'; DELETE FROM files"));
  assert.equal(run(sql, []).status, 0);
});

test('an audit event cannot point at a different owner’s revision', async () => {
  const sql = await fixture(db => db.exec(`
    INSERT INTO changes VALUES('evt','usr_b',1,'app',NULL,'Run','project','p',NULL,1,'Saved record',NULL)`));
  assert.ok(run(sql).findings.some(f => f.table === 'changes' && f.code === 'cross-account'));
});
