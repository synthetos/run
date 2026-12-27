import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolated } from '../account/preview.mjs';
import { restore, inspect } from '../account/restore.mjs';
import { readRows, insertRows, schema } from '../account/database.mjs';
import { sha, selectAccount, fingerprint } from '../account/verify.mjs';
import { readdirSync } from 'node:fs';

const pinned = new URL('../../../workers/run/node_modules/wrangler/package.json', import.meta.url);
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

test('isolated and staging-shaped D1/R2 preserve revision 1, audit IDs, quotas and the control account', async () => {
  const a = await isolated(pinned, async source => {
    await seed(source, 'usr_a');
    await seed(source, 'usr_b');
    return selectAccount(await readRows(source.db), 'usr_a');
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
    await assert.rejects(insertRows(target.db, collision, columns));
    assert.equal(await inspect(target), b);
    await restore(target, () => bytes, a, 'usr_b');
    assert.equal(await inspect(target, 'usr_b'), b);
    assert.equal(await inspect(target, 'usr_a'), fingerprint(a));
    await assert.rejects(restore(target, () => bytes, a, 'usr_b'));
  });
});
