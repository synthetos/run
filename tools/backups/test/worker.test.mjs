import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { dumpDatabase } from '../../../workers/backup/src/dump.ts';
import { splitSql } from '../../../workers/backup/src/sql.ts';
import { backupScheduled } from '../../../workers/backup/src/scheduled.ts';
import { restoreScratch } from '../../../workers/backup/src/restore.ts';
import { upload, download } from '../../../workers/backup/src/archive.ts';
import { fixture } from './fixture.mjs';

function local() {
  const db = new DatabaseSync(':memory:');
  const wrap = (sql, args = []) => ({
    sql, bind: (...values) => wrap(sql, values),
    all: async () => ({ success: true, results: db.prepare(sql).all(...args.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v)).map(row => ({ ...row })) }),
  });
  return { db, prepare: wrap, batch: async statements => {
    db.exec('BEGIN');
    try { const result = []; for (const s of statements) result.push(await s.all()); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  } };
}
function bucket() {
  const values = new Map();
  return { values, head: async key => values.has(key) ? {} : null,
    put: async (key, value, options) => { assert.equal(options.onlyIf.get('If-None-Match'), '*'); if (values.has(key)) return null; values.set(key, value); return {}; },
    get: async key => values.has(key) ? { arrayBuffer: async () => new Response(values.get(key)).arrayBuffer(), text: async () => new Response(values.get(key)).text() } : null,
  };
}
test('dump round trip preserves exact values, empty tables, indexes and trigger bodies', async () => {
  const source = local(), target = local();
  try {
    source.db.exec(fixture);
    const dump = await dumpDatabase(source);
    assert.equal(dump.paged, false);
    assert.deepEqual(dump.counts, { audit: 0, data: 2, empty_table: 0 });
    for (const statement of splitSql(dump.sql)) target.db.exec(statement);
    for (const query of ["SELECT id,hex(txt) txt,hex(b) b,CAST(n AS TEXT) n,printf('%!.17g',r) r,empty FROM data ORDER BY id", "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name"]) assert.deepEqual(target.db.prepare(query).all(), source.db.prepare(query).all());
    target.db.exec("INSERT INTO data(id) VALUES(3)"); assert.equal(target.db.prepare('SELECT count(*) n FROM audit').get().n, 2);
  } finally { source.db.close(); target.db.close(); }
});
test('paged dumps use exact rowid cursors and explicitly mark their weaker consistency', async () => {
  const source = local();
  try { source.db.exec(fixture); for (let i = 3; i < 140; i++) source.db.exec(`INSERT INTO data(id) VALUES(${i})`); const dump = await dumpDatabase(source, 1); assert.equal(dump.paged, true); assert.equal(dump.counts.data, 139); }
  finally { source.db.close(); }
});
test('archive readback, collision and checksum mismatch', async () => {
  const r2 = bucket(), key = 'run/run-auth/2026-11-01/run-auth-2026-11-01T0715Z.sql.gz';
  await upload(r2, key, fixture); assert.equal(await download(r2, key), fixture);
  await assert.rejects(upload(r2, key, fixture), /exists/);
  r2.values.set(`${key}.sha256`, 'bad'); await assert.rejects(download(r2, key), /checksum/);
  const mismatch = bucket(); const original = mismatch.get; mismatch.get = async key => key.endsWith('.sha256') ? { text: async () => 'bad' } : original(key);
  await assert.rejects(upload(mismatch, key, fixture), /checksum/);
});
test('scratch is emptied on restore failure and monthly branch only runs on day one', async () => {
  const source = local(), scratch = local(); source.db.exec(fixture);
  try {
    const dump = await dumpDatabase(source);
    await assert.rejects(restoreScratch(scratch, dump.sql, { ...dump.counts, data: 900 }), /counts/);
    assert.equal(scratch.db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table'").get().n, 0);
    for (const day of [1, 2]) {
      const logs = []; let restores = 0;
      const target = { ...scratch, batch: async statements => { restores++; return scratch.batch(statements); } };
      await backupScheduled('run', 'production', [{ name: 'run-auth', database: source }], target, bucket(), new Date(`2026-11-0${day}T07:50:00Z`), r => logs.push(r));
      assert.equal(restores > 0, day === 1); assert.equal(logs.length, 1); assert.equal(logs[0].status, 'ok'); assert.ok(!JSON.stringify(logs).includes('quote'));
    }
  } finally { source.db.close(); scratch.db.close(); }
});
test('SQL splitter refuses incomplete tokens and preserves comments, strings and triggers', () => {
  for (const sql of ["CREATE TABLE x(a TEXT DEFAULT 'missing)", '/* missing', 'CREATE TRIGGER t AFTER INSERT ON x BEGIN SELECT 1;']) assert.throws(() => splitSql(sql));
  assert.equal(splitSql("-- header\nCREATE TABLE x(a TEXT DEFAULT ';'); /* ; */ INSERT INTO x VALUES('it''s;ok'); -- tail").length, 2);
});
import worker from '../../../workers/backup/src/index.ts';
test('Worker HTTP entry is inert; failure logs never include a D1 error or row value', async () => {
  assert.equal(worker.fetch().status, 404);
  const logs = [];
  const failed = { prepare: () => ({ all: async () => { throw new Error('secret row text'); } }) };
  await assert.rejects(backupScheduled('accounts', 'production', [{ name: 'identity', database: failed }], { prepare: () => { throw new Error('Scratch must not be reached'); } }, bucket(), new Date('2026-11-02T07:45:00Z'), r => logs.push(r)), error => !error.message.includes('secret row'));
  assert.equal(logs.length, 1); assert.equal(logs[0].stage, 'dump'); assert.ok(!JSON.stringify(logs).includes('secret row'));
});

test('the deployed cron backs up both auth and data through the same restore-tested path', async () => {
  const { default: worker } = await import('../../../workers/backup/src/index.ts');
  const auth = local(), data = local(), scratch = local(), objects = bucket(), logs = [];
  const original = console.log;
  try {
    auth.db.exec('CREATE TABLE auth_test(id INTEGER); INSERT INTO auth_test VALUES(1);');
    data.db.exec('CREATE TABLE files_test(id INTEGER); INSERT INTO files_test VALUES(2);');
    console.log = line => logs.push(JSON.parse(line));
    await worker.scheduled({ scheduledTime: Date.parse('2026-12-01T07:50:00Z') }, { SOURCE: auth, SOURCE_DATA: data, SCRATCH: scratch, BACKUPS: objects, BACKUP_ENV: 'production' });
    assert.deepEqual(logs.filter(l => l.database).map(l => [l.database, l.status, l.restore]), [['run-auth', 'ok', 'passed-and-emptied'], ['run-data', 'ok', 'passed-and-emptied']]);
    assert.ok([...objects.values.keys()].some(key => key.includes('/run-data/')));
    assert.equal(data.db.prepare('SELECT id FROM files_test').get().id, 2);
  } finally { console.log = original; auth.db.close(); data.db.close(); scratch.db.close(); }
});

import { readFileSync, readdirSync } from 'node:fs';
import { restoreStatement } from '../../../workers/backup/src/statement.ts';
import { filesScheduled } from '../../../workers/backup/src/files-scheduled.ts';
import { FakeFiles, sha, virtualClock } from './files-fixture.mjs';

function seedLibrary(db, files) {
  const migrations = new URL('../../../workers/run-data/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  const save = db.prepare("INSERT INTO record_revisions VALUES(?,?,?,?,?,?,?,?, 'app',NULL,'Run',123)");
  for (const user of ['usr_a', 'usr_b']) {
    db.prepare('INSERT INTO account_storage(user_id,limit_bytes) VALUES(?,1000000)').run(user);
    const hashes = [Buffer.from('G1 X1\n'), Buffer.from([0, 255, 128])].map((bytes, i) => {
      const hash = sha(bytes), token = user.at(-1).repeat(31) + i;
      files.seed(`u/${user}/${hash}-${token}`, bytes);
      db.prepare("INSERT INTO files VALUES(?,?,?,'ready',?,123,'Run')").run(user, hash, bytes.length, token);
      return hash;
    });
    for (const kind of ['tool', 'material', 'machine', 'project', 'setup']) {
      for (const rev of [1, 2]) {
        const json = JSON.stringify({ name: `${user}'s Ø ½;\n${rev}`, ...(kind === 'project' && { files: hashes }) });
        save.run(user, kind, kind, rev, rev === 1 ? null : 1, json, sha(json), Buffer.byteLength(json));
      }
    }
    db.prepare("UPDATE records SET archived_at=456 WHERE user_id=? AND kind='tool'").run(user);
  }
}

test('staging archive round trip preserves two account libraries and exact token-keyed file bytes', async () => {
  const source = local(), target = local(), archives = bucket();
  const files = new FakeFiles(), copies = new FakeFiles();
  try {
    seedLibrary(source.db, files);
    const dump = await dumpDatabase(source);
    assert.deepEqual(dump.counts, { account_storage: 2, changes: 20, files: 4, records: 10, record_revisions: 20 });
    const key = 'staging/run/run-data-staging/2026-11-02/run-data-staging-2026-11-02T0735Z.sql.gz';
    await upload(archives, key, dump.sql);
    const sql = await download(archives, key);
    await restoreScratch(target, sql, dump.counts);
    // Scratch cleans itself. Repeat its import to inspect every column before disposal.
    await target.batch(splitSql(sql).map(statement => restoreStatement(target, statement)));
    for (const table of Object.keys(dump.counts)) {
      const rows = db => db.prepare(`SELECT * FROM "${table}" ORDER BY user_id, 2, 3, rowid`).all();
      assert.deepEqual(rows(target.db), rows(source.db), table);
    }
    const clock = virtualClock();
    await filesScheduled({ source: files, backup: copies, environment: 'staging',
      date: new Date('2026-11-02T07:35:00Z'), log: () => {} }, { now: clock.now, sleep: clock.sleep });
    const restored = new FakeFiles();
    for (const row of target.db.prepare("SELECT * FROM files WHERE state='ready'").all()) {
      const path = `u/${row.user_id}/${row.sha256}-${row.token}`;
      const object = await copies.get(`staging/files/${path}`);
      assert.ok(object);
      await restored.put(path, object.body, { sha256: row.sha256 });
      const bytes = Buffer.from(await new Response((await restored.get(path)).body).arrayBuffer());
      assert.equal(bytes.length, row.bytes);
      assert.equal(sha(bytes), row.sha256);
      assert.deepEqual(bytes, files.values.get(path).bytes);
    }
    assert.deepEqual([...restored.values.keys()].sort(), [...files.values.keys()].sort());
  } finally { source.db.close(); target.db.close(); }
});

test('restore keeps quoted delimiters and comments attached to their statements', () => {
  const first = 'SELECT [x;y], "a"";b", `c``;d`, \'it\'\';s\'';
  assert.deepEqual(splitSql(' ;; ' + first + '; /* ; */ SELECT 2; -- end'), [first, '/* ; */ SELECT 2']);
  assert.deepEqual(splitSql('SELECT 1-- ;\n; SELECT 2'), ['SELECT 1-- ;', 'SELECT 2']);
  assert.throws(() => splitSql('-- only\n -- tail'), /Empty SQL dump/);
  assert.deepEqual(splitSql('SELECT [x]]; SELECT 2'), ['SELECT [x]]', 'SELECT 2']);
  assert.throws(() => splitSql('SELECT [x;'), /Incomplete SQL statement/);
});

for (const prefix of ['CREATE', 'create TEMP', 'Create TEMPORARY']) {
  test(prefix + ' trigger ends after both CASE and BEGIN close', () => {
    const trigger = prefix + ' TRIGGER t AFTER INSERT ON x BEGIN SELECT CASE WHEN 1 THEN 2 END; SELECT 3; END';
    assert.deepEqual(splitSql(trigger + '; SELECT 4;'), [trigger, 'SELECT 4']);
    assert.deepEqual(splitSql(trigger), [trigger]);
  });
}
