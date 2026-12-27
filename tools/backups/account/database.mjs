import { readFileSync, readdirSync } from 'node:fs';
import { splitSql } from '../../../workers/backup/src/sql.ts';
import { tables } from '../account-data.mjs';
import { requireOk } from './verify.mjs';

const dir = new URL('../../../workers/run-data/migrations/', import.meta.url);
export const migrations = readdirSync(dir).filter(n => n.endsWith('.sql')).sort();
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

// Budget the exact SQL and bound values before copying any R2 object.
// These conservative rehearsal limits apply equally to preview and promotion.
export function planRows(data, columns) {
  const plan = triggers.map(name => ({ sql: 'DROP TRIGGER ' + name, params: [] }));
  for (const table of tables) {
    const names = columns[table];
    const sql = 'INSERT INTO ' + table + '(' + names.join(',') +
      ') VALUES (' + names.map(() => '?').join(',') + ')';
    for (const row of data[table]) {
      requireOk(Object.keys(row).length === names.length && names.every(n => Object.hasOwn(row, n)));
      plan.push({ sql, params: names.map(n => row[n]) });
    }
  }
  plan.push(...definitions.map(sql => ({ sql, params: [] })));
  requireOk(plan.length <= 100 && Buffer.byteLength(JSON.stringify(plan)) <= 1024 * 1024);
  return plan;
}

// One transactional batch. Never execute archive SQL or leave triggers disabled
// between calls. account_storage is inserted first so a concurrent signup aborts.
export async function insertRows(db, plan) {
  const statements = plan.map(({ sql, params }) => {
    const statement = db.prepare(sql);
    return params.length ? statement.bind(...params) : statement;
  });
  const results = await db.batch(statements);
  requireOk(results.length === statements.length && results.every(r => r.success));
}
