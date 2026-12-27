// Read Worker dumps as data. Never hand input statements to a SQL engine.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { splitSql } from '../../workers/backup/src/sql.ts';
import { builtinMaterial } from '../../packages/library/src/seed.ts';
import { SEED_TOOLS } from '../../apps/web/src/workspace/librarySeed.ts';

const tables = ['account_storage', 'records', 'record_revisions', 'changes', 'files'];
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
function literal(value) {
  if (value === 'NULL') return null;
  if (/^-?\d+$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value);
  const text = /^CAST\(X'((?:[A-F0-9]{2})*)' AS TEXT\)$/.exec(value);
  if (!text) throw Error();
  return decoder.decode(Buffer.from(text[1], 'hex'));
}

function parse(sql) {
  const data = Object.fromEntries(tables.map(name => [name, []]));
  const schema = new Set();
  for (const statement of splitSql(sql)) {
    const table = /^CREATE TABLE "?([\w]+)"?\s*\(/i.exec(statement);
    if (table) { schema.add(table[1]); continue; }
    if (/^(?:CREATE (?:UNIQUE )?(?:INDEX|TRIGGER) |PRAGMA defer_foreign_keys=ON$)/i.test(statement)) continue;
    const insert = /^INSERT INTO "(\w+)" \(("[\w]+"(?:,"[\w]+")*)\) VALUES \((.*)\)$/.exec(statement);
    if (!insert || !schema.has(insert[1])) throw Error();
    const [, name, fields, values] = insert;
    if (!tables.includes(name)) continue;
    const names = fields.replaceAll('"', '').split(','), parts = values.split(',');
    if (names.length !== parts.length || new Set(names).size !== names.length) throw Error();
    const row = Object.fromEntries(names.map((field, i) => [field, literal(parts[i])]));
    if (!row.user_id || !Object.hasOwn(row, 'user_id')) throw Error();
    data[name].push(row);
  }
  if (!tables.every(name => schema.has(name))) throw Error();
  return data;
}

const key = (...parts) => JSON.stringify(parts);
function indexByOwner(rows, identity) {
  const scoped = new Map(), known = new Set();
  for (const row of rows) {
    const id = identity(row), scopedId = key(row.user_id, ...id);
    if (scoped.has(scopedId)) throw Error();
    scoped.set(scopedId, row);
    known.add(key(...id));
  }
  return {
    get: (user, ...id) => scoped.get(key(user, ...id)),
    any: (...id) => known.has(key(...id)),
  };
}

function checkProject(project, user, indexes, report) {
  const { records, files } = indexes;
  function record(kind, ref) {
    if (!ref || records.get(user, kind, ref.id)) return;
    if (kind === 'tool' && SEED_TOOLS.some(entry => entry.tool.id === ref.id)) return;
    if (kind === 'material' && builtinMaterial(ref.id)) return;
    report('project-record', kind);
    if (records.any(kind, ref.id)) report('cross-account', kind);
  }
  for (const item of [...project.files, ...project.images]) {
    const file = files.get(user, item.hash);
    if (!file || file.state !== 'ready' || file.bytes !== item.size) report('project-file', item.id);
    if (!file && files.any(item.hash)) report('cross-account', item.id);
  }
  if (project.cover != null && !project.images.some(i => i.id === project.cover)) report('project-cover');
  record('machine', project.setup.machine);
  record('material', project.setup.material);
  for (const tool of project.setup.tools) record('tool', tool);
  checkJobs(project, record, report);
}

function checkJobs(project, record, report) {
  const byId = new Map(project.files.map(f => [f.id, f]));
  for (const job of project.jobs) {
    record('machine', job.machine);
    for (const tool of job.setup.tools) record('tool', tool);
    for (const id of [job.projectId, job.file?.projectId]) if (id != null) record('project', { id });
    for (const ref of [...job.setup.references, ...(job.file ? [job.file] : [])]) {
      const linked = byId.get(ref.fileId);
      if (!linked || linked.hash !== ref.hash || (ref.size != null && linked.size !== ref.size)) report('job-file', job.id);
    }
  }
}

function checkObjects(files, keys, findings) {
  const objects = new Set(keys);
  if (!Array.isArray(keys) || objects.size !== keys.length) throw Error();
  const suffixes = new Set();
  for (const path of objects) {
    if (typeof path !== 'string' || !/^u\/usr_[\w-]+\/[a-f0-9]{64}-[a-f0-9]{32}$/.test(path)) throw Error();
    suffixes.add(path.split('/')[2]);
  }
  for (const file of files) {
    const suffix = file.sha256 + '-' + file.token;
    const path = 'u/' + file.user_id + '/' + suffix;
    if (objects.delete(path)) continue;
    findings.push({ code: 'missing-object', table: 'files', path });
    if (suffixes.has(suffix)) findings.push({ code: 'cross-account', table: 'files', path });
  }
  for (const path of objects) findings.push({ code: 'orphan-object', table: 'objects', path });
}

function checkRow(table, row, context) {
  const { report, parent, records, revisions, files, used } = context;
  const user = row.user_id;
  if (table === 'records') {
    const head = parent(revisions, 'missing-head', row.kind, row.id, row.head_rev);
    if (head && row.kind === 'project' && row.archived_at === null) {
      checkProject(JSON.parse(head.content_json), user, { records, files }, report);
    }
  }
  if (table === 'record_revisions') {
    parent(records, 'missing-record', row.kind, row.id);
    if (row.parent_rev !== null) parent(revisions, 'missing-parent', row.kind, row.id, row.parent_rev);
    if (row.rev !== (row.parent_rev ?? 0) + 1) report('revision-order');
    used.set(user, (used.get(user) ?? 0) + row.content_bytes);
  }
  if (table === 'files') {
    used.set(user, (used.get(user) ?? 0) + row.bytes);
    if (row.state !== 'ready') report('unsettled-file', row.state);
  }
  if (table === 'changes') checkChange(row, context);
}

function checkChange(row, { changes, revisions, records, parent }) {
  if (row.undone_by !== null) parent(changes, 'missing-undo', row.undone_by);
  // File events survive removal. Only record revisions are permanent.
  if (row.object_kind === 'file') return;
  parent(records, 'missing-record', row.object_kind, row.object_id);
  for (const rev of new Set([row.rev_before, row.rev_after])) {
    if (rev !== null) parent(revisions, 'missing-change-revision', row.object_kind, row.object_id, rev);
  }
}

function check(data, keys) {
  const findings = [];
  const records = indexByOwner(data.records, r => [r.kind, r.id]);
  const revisions = indexByOwner(data.record_revisions, r => [r.kind, r.id, r.rev]);
  const files = indexByOwner(data.files, r => [r.sha256]);
  const changes = indexByOwner(data.changes, r => [r.id]);
  const accounts = new Set(data.account_storage.map(r => r.user_id));
  const used = new Map(data.account_storage.map(r => [r.user_id, 0]));
  for (const table of tables) {
    for (const [i, row] of data[table].entries()) {
      const user = row.user_id;
      const report = (code, detail) => findings.push({ code, table, row: i + 1, detail });
      function parent(index, code, ...id) {
        const found = index.get(user, ...id);
        if (!found) {
          report(code);
          if (index.any(...id)) report('cross-account', code);
        }
        return found;
      }
      if (!accounts.has(user)) report('missing-account');
      const context = { report, parent, records, revisions, changes, files, used };
      checkRow(table, row, context);
    }
  }
  for (const [i, row] of data.account_storage.entries()) {
    const expected = used.get(row.user_id);
    if (expected !== row.used_bytes || expected > row.limit_bytes) {
      findings.push({ code: 'quota', table: 'account_storage', row: i + 1, expected, stored: row.used_bytes });
    }
  }
  if (keys !== undefined) checkObjects(data.files, keys, findings);
  return { objectsChecked: keys !== undefined, findings };
}

try {
  const [dump, manifest, ...extra] = process.argv.slice(2);
  if (!dump || extra.length) throw Error();
  const bytes = readFileSync(dump === '-' ? 0 : dump);
  const sql = decoder.decode(dump.endsWith('.gz') ? gunzipSync(bytes, { maxOutputLength: 16 * 1024 * 1024 }) : bytes);
  const keys = manifest === undefined ? undefined : JSON.parse(readFileSync(manifest, 'utf8'));
  const result = check(parse(sql), keys);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.findings.length ? 1 : 0;
} catch {
  console.error('Invalid or unreadable Run backup. Usage: node tools/backups/check-account-data.mjs dump.sql[.gz] [keys.json]');
  process.exitCode = 2;
}
