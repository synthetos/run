import { main } from '../account/cli.mjs';
import { fixture as commandEnv } from './restore-fixture.mjs';
import { dumpDatabase } from '../../../workers/backup/src/dump.ts';
import { checksumText } from '../../../workers/backup/src/format.ts';
import { gzipSync } from 'node:zlib';
import { load } from '../account/source.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pinned, isolated } from '../account/preview.mjs';
import { restore, inspect } from '../account/restore.mjs';
import { readRows, insertRows, planRows, schema } from '../account/database.mjs';
import { sha, fileKey, selectAccount, fingerprint } from '../account/verify.mjs';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const missing = !existsSync(pinned) && 'Install ci/deploy-toolchain dependencies for Miniflare';
if (missing && process.env.CI) throw Error(missing);
const options = { skip: missing };
const bytes = Buffer.from('shared object');
async function seed({ db, bucket }, user) {
  await db.prepare('INSERT INTO account_storage VALUES(?,0,10000)').bind(user).run();
  const token = 'a'.repeat(32);
  await bucket.put('u/' + user + '/' + sha(bytes) + '-' + token, bytes);
  await db.prepare("INSERT INTO files VALUES(?,?,?,'ready',?,1,'Run')").bind(user, sha(bytes), bytes.length, token).run();
  for (const rev of [1, 2]) {
    await db.prepare("INSERT INTO record_revisions VALUES(?,'tool','id',?,?,?, ?,2,'app',NULL,'Run',1)")
      .bind(user, rev, rev === 1 ? null : 1, '{}', sha('{}')).run();
  }
  await db.prepare("UPDATE records SET archived_at=4 WHERE user_id=?").bind(user).run();
}
async function ledger(db) {
  await db.prepare('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY,name TEXT)').run();
  for (const n of readdirSync(new URL('../../../workers/run-data/migrations/', import.meta.url)).filter(n => n.endsWith('.sql')).sort()) {
    await db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').bind(n).run();
  }
}

test('isolated and staging-shaped D1/R2 preserve revision 1, audit IDs, quotas and the control account', options, async () => {
  const a = await isolated(pinned, async source => {
    await seed(source, 'usr_a');
    await seed(source, 'usr_b');
    await ledger(source.db);
    const dump = await dumpDatabase(source.db);
    const compressed = gzipSync(dump.sql);
    const key = 'staging/run/run-data-staging/2026-12-20/run-data-staging-2026-12-20T0735Z.sql.gz';
    const entry = { subject: 'usr_a', control: 'usr_b', digest: sha(compressed),
      sql: { key, database: 'run-data-staging', consistency: 'single-batch', status: 'ok', rows: dump.counts },
      files: { status: 'ok', sourceComplete: true, backupComplete: true } };
    const get = path => path === key ? compressed : Buffer.from(checksumText(entry.digest, key));
    const { data } = await load(entry, key, get);
    assert.equal(fingerprint(data), fingerprint(selectAccount(await readRows(source.db), 'usr_a')));
    entry.sql.rows.files++;
    await assert.rejects(load(entry, key, get));
    return data;
  });
  await isolated(pinned, async target => {
    await assert.rejects(restore(target, () => Buffer.from('wrong'), a));
    await restore(target, () => bytes, a);
    assert.equal(await inspect(target), fingerprint(a));
    await assert.rejects(restore(target, () => bytes, a));
  });
  await isolated(pinned, async target => {
    await ledger(target.db);
    await seed(target, 'usr_b');
    const b = await inspect(target, 'usr_b');
    const columns = await schema(target.db, true);
    const collision = structuredClone(a);
    collision.changes[0].id = (await readRows(target.db)).changes[0].id;
    await assert.rejects(insertRows(target.db, planRows(collision, columns)));
    assert.equal(await inspect(target), b);
    await restore(target, () => bytes, a, 'usr_b');
    assert.equal(await inspect(target, 'usr_b'), b);
    assert.equal(await inspect(target, 'usr_a'), fingerprint(a));
    await assert.rejects(restore(target, () => bytes, a, 'usr_b'));
  });
});

let seeded;
async function fixture() {
  seeded ??= isolated(pinned, async source => {
    await seed(source, 'usr_a');
    return selectAccount(await readRows(source.db), 'usr_a');
  });
  return structuredClone(await seeded);
}

async function assertEmpty(db) {
  const rows = await readRows(db, 'usr_a');
  for (const table of Object.values(rows)) assert.equal(table.length, 0);
}

// Capture the actual statement text, including trigger definitions, before padding one audit field.
function sizeBatch(data, columns, size) {
  const length = Buffer.byteLength(JSON.stringify(planRows(data, columns)));
  const padding = size - length;
  data.changes[0].summary += 'é'.repeat(Math.floor(padding / 2)) + 'x'.repeat(padding % 2);
}

for (const [unit, limit] of [['statements', 100], ['bytes', 1024 * 1024]]) {
  for (const size of [limit, limit + 1]) {
    test(`restore batch with ${size} ${unit} checks limits before R2 writes`, options, async () => {
      const data = await fixture();
      await isolated(pinned, async target => {
        if (unit === 'bytes') {
          sizeBatch(data, await schema(target.db, false), size);
        } else {
          const rows = Object.values(data).flat().length;
          for (let i = rows; i < size - 6; i++) {
            data.changes.push({ ...data.changes[0], id: i.toString(16).padStart(32, '0') });
          }
        }
        selectAccount(data, 'usr_a');
        if (size === limit) {
          await restore(target, () => bytes, data);
          assert.equal(await inspect(target), fingerprint(data));
        } else {
          let puts = 0;
          const bucket = {
            list: opts => target.bucket.list(opts),
            get: key => target.bucket.get(key),
            put: (...args) => { puts++; return target.bucket.put(...args); },
          };
          await assert.rejects(restore({ db: target.db, bucket }, () => bytes, data));
          assert.equal(puts, 0);
          await assertEmpty(target.db);
        }
      });
    });
  }
}

function stagingCase(name, run) {
  test(name, options, async () => {
    const data = await fixture();
    await isolated(pinned, async target => {
      await ledger(target.db);
      await seed(target, 'usr_b');
      await run(target, data, fileKey(data.files[0]));
    });
  });
}

async function refusesBeforeSource(target, data) {
  let calls = 0;
  const source = () => { calls++; return bytes; };
  await assertEmpty(target.db);
  await assert.rejects(restore(target, source, data, 'usr_b'));
  assert.equal(calls, 0);
  await assertEmpty(target.db);
}

for (const kind of ['orphan', 'destination']) {
  stagingCase(`preexisting ${kind} key blocks restore before source reads`, async (target, data, key) => {
    const existing = kind === 'destination' ? key : fileKey({ ...data.files[0], sha256: sha('orphan') });
    await target.bucket.put(existing, 'orphan');
    await refusesBeforeSource(target, data);
    assert.equal(await (await target.bucket.get(existing)).text(), 'orphan');
  });
}

stagingCase('D1 collision leaves the copied object and blocks a retry', async (target, data, key) => {
  const collision = structuredClone(data);
  collision.changes[0].id = (await readRows(target.db, 'usr_b')).changes[0].id;
  await assert.rejects(restore(target, () => bytes, collision, 'usr_b'), /UNIQUE constraint failed: changes.id/);
  assert.deepEqual(Buffer.from(await (await target.bucket.get(key)).arrayBuffer()), bytes);
  await refusesBeforeSource(target, data);
});

// Identical racing bytes would pass a subsequent checksum if the conditional result were ignored.
for (const value of ['racing write', bytes.toString()]) {
  stagingCase(`conditional put refuses a concurrent "${value}" during source read`, async (target, data, key) => {
    let raced = false;
    await assert.rejects(restore(target, async path => {
      await target.bucket.put(path, value);
      raced = true;
      return bytes;
    }, data, 'usr_b'));
    assert.ok(raced);
    assert.equal(await (await target.bucket.get(key)).text(), value);
    await assertEmpty(target.db);
  });
}

stagingCase('corrupt first R2 readback blocks D1 even if later reads are correct', async (target, data, key) => {
  let reads = 0;
  const bucket = {
    list: opts => target.bucket.list(opts),
    put: (...args) => target.bucket.put(...args),
    get: async path => {
      const object = await target.bucket.get(path);
      if (path !== key || ++reads !== 1) return object;
      return { size: object.size, arrayBuffer: async () => new ArrayBuffer(object.size) };
    },
  };
  await assert.rejects(restore({ db: target.db, bucket }, () => bytes, data, 'usr_b'));
  assert.equal(reads, 1);
  await assertEmpty(target.db);
});

test('subject cannot serve as control even before opening D1', options, async () => {
  const data = await fixture();
  let accesses = 0;
  const target = { get db() { accesses++; throw Error('unexpected D1 access'); } };
  await assert.rejects(restore(target, () => bytes, data, 'usr_a'));
  assert.equal(accesses, 0);
});

stagingCase('control fingerprint catches a valid quota change after insertion', async (target, data) => {
  const before = await inspect(target, 'usr_b');
  const db = {
    prepare: sql => target.db.prepare(sql),
    batch: async statements => {
      const results = await target.db.batch(statements);
      if (statements.length > Object.keys(data).length) {
        await target.db.prepare("UPDATE account_storage SET limit_bytes=20000 WHERE user_id='usr_b'").run();
      }
      return results;
    },
  };
  await assert.rejects(restore({ db, bucket: target.bucket }, () => bytes, data, 'usr_b'));
  assert.equal(await inspect(target, 'usr_a'), fingerprint(data));
  assert.notEqual(await inspect(target, 'usr_b'), before);
});

stagingCase('a row with a different primary key blocks all writes at TARGET_EMPTY', async (target, data) => {
  await target.db.prepare("INSERT INTO changes VALUES('other','usr_a',1,'app',NULL,'Run','tool','other',NULL,1,'old',NULL)").run();
  const before = await readRows(target.db);
  const control = await inspect(target, 'usr_b');
  let last;
  let reads = 0;
  const source = () => { reads++; return bytes; };
  await assert.rejects(restore({ ...target, mark: code => { last = code; } }, source, data, 'usr_b'));
  assert.equal(last, 'TARGET_EMPTY');
  assert.equal(reads, 0);
  assert.deepEqual(await readRows(target.db), before);
  assert.deepEqual((await target.bucket.list({ prefix: 'u/usr_a/' })).objects, []);
  assert.equal(await inspect(target, 'usr_b'), control);
});

for (const phase of ['PREVIEW', 'STAGING']) {
  test('promotion reports ' + phase + ':D1_INSERT at the failing target', options, async t => {
    const env = commandEnv(t);
    const data = await fixture();
    const services = { load: async () => ({ data, source: () => bytes }), isolated, staging: () => assert.fail('unexpected staging call') };
    await main(env, 'preview', services);
    env.APPROVED_RECEIPT = readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('=')[1];
    services[phase === 'PREVIEW' ? 'isolated' : 'staging'] = (_, run) => isolated(pinned, async target => {
      if (phase === 'STAGING') {
        await ledger(target.db);
        await seed(target, 'usr_b');
      }
      const db = {
        prepare(sql) {
          if (sql.startsWith('DROP TRIGGER')) throw Error('simulated insert failure');
          return target.db.prepare(sql);
        },
        batch: statements => target.db.batch(statements),
      };
      return run({ db, bucket: target.bucket });
    });
    await assert.rejects(main(env, 'promote', services), /simulated insert failure/);
    const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
    assert.equal(summary.trim().split('\n').at(-1), 'Restore failed: ' + phase + ':D1_INSERT (demo).');
  });
}
