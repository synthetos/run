import { createHash } from 'node:crypto';
import { check, tables } from '../account-data.mjs';

export function requireOk(value) {
  if (!value) throw Error('Restore check failed');
}
export const sha = bytes => createHash('sha256').update(Buffer.from(bytes)).digest('hex');
export const fileKey = f => 'u/' + f.user_id + '/' + f.sha256 + '-' + f.token;
export function verifyBytes(file, bytes) {
  requireOk(bytes.byteLength === file.bytes && sha(bytes) === file.sha256);
}
export function selectAccount(data, subject) {
  requireOk(/^usr_[\w-]+$/.test(subject));
  const selected = Object.fromEntries(tables.map(t => [t, data[t].filter(r => r.user_id === subject)]));
  requireOk(selected.account_storage.length === 1);
  // Derived keys check format only. inspect() verifies actual bucket listings and bytes.
  const result = check(selected, selected.files.map(fileKey));
  requireOk(result.objectsChecked && !result.findings.length);
  const histories = new Map();
  for (const row of selected.record_revisions) {
    const id = JSON.stringify([row.kind, row.id]);
    const revisions = histories.get(id) ?? new Set();
    revisions.add(row.rev);
    histories.set(id, revisions);
    JSON.parse(row.content_json);
    requireOk(Buffer.byteLength(row.content_json) === row.content_bytes && sha(row.content_json) === row.content_sha256);
  }
  for (const row of selected.records) {
    const history = histories.get(JSON.stringify([row.kind, row.id]));
    // The checker walks parents. list() also needs revision one, even on archived heads.
    requireOk(history?.has(1) && history.size === row.head_rev);
  }
  return selected;
}

// Independent of D1 row and column order. Preserve every value and its type.
export function fingerprint(data) {
  return sha(JSON.stringify(tables.map(t => data[t].map(row =>
    JSON.stringify(Object.keys(row).sort().map(k => [k, row[k]]))).sort())));
}
