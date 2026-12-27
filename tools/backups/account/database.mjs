import { readFileSync, readdirSync } from 'node:fs';
import { splitSql } from '../../../workers/backup/src/sql.ts';
import { tables } from '../account-data.mjs';
import { requireOk } from './verify.mjs';

const dir = new URL('../../../workers/run-data/migrations/', import.meta.url);
const migrations = readdirSync(dir).filter(n => n.endsWith('.sql')).sort();
const sql = migrations.flatMap(n => splitSql(readFileSync(new URL(n, dir), 'utf8')));
const triggers = ['revision_apply', 'revision_cas', 'file_add'];
const definitions = triggers.map(name => sql.findLast(s => s.startsWith('CREATE TRIGGER ' + name + ' ')));

export async function initialize(db) {
  await db.batch(sql.map(s => db.prepare(s)));
}
export async function readRows(db, subject) {
  const results = await db.batch(tables.map(t => subject ?
    db.prepare('SELECT * FROM ' + t + ' WHERE user_id=?').bind(subject) : db.prepare('SELECT * FROM ' + t)));
  requireOk(results.every(r => r.success));
  return Object.fromEntries(tables.map((t, i) => [t, results[i].results]));
}

export async function schema(db, live) {
  if (live) {
    const applied = await db.prepare('SELECT name FROM d1_migrations ORDER BY id').all();
    requireOk(JSON.stringify(applied.results.map(r => r.name)) === JSON.stringify(migrations));
  }
  const info = await db.prepare("SELECT name, sql FROM sqlite_master WHERE type='trigger'").all();
  requireOk(definitions.every((s, i) => s && info.results.some(r => r.name === triggers[i] && r.sql === s)));
  const columns = {};
  for (const table of tables) {
    const result = await db.prepare("SELECT name FROM pragma_table_info('" + table + "') ORDER BY cid").all();
    columns[table] = result.results.map(r => r.name);
    requireOk(columns[table].includes('user_id') && columns[table].every(c => /^[a-z_0-9]+$/.test(c)));
  }
  return columns;
}

// One transactional batch. Never execute archive SQL or leave triggers disabled
// between calls. account_storage is inserted first so a concurrent signup aborts.
export async function insertRows(db, data, columns) {
  const statements = triggers.map(name => db.prepare('DROP TRIGGER ' + name));
  for (const table of tables) {
    const names = columns[table];
    const insert = db.prepare('INSERT INTO ' + table + '(' + names.join(',') +
      ') VALUES (' + names.map(() => '?').join(',') + ')');
    for (const row of data[table]) {
      requireOk(Object.keys(row).length === names.length && names.every(n => Object.hasOwn(row, n)));
      statements.push(insert.bind(...names.map(n => row[n])));
    }
  }
  statements.push(...definitions.map(s => db.prepare(s)));
  const results = await db.batch(statements);
  requireOk(results.length === statements.length && results.every(r => r.success));
}
