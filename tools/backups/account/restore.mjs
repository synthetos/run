import { tables, check } from '../account-data.mjs';
import { readRows, insertRows, planRows, schema } from './database.mjs';
import { fingerprint, requireOk, fileKey, verifyBytes, selectAccount } from './verify.mjs';

async function keys(bucket, subject) {
  const result = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix: subject ? 'u/' + subject + '/' : '', cursor });
    result.push(...page.objects.map(o => o.key));
    requireOk(!page.truncated || page.cursor && page.cursor !== cursor);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return result;
}

export async function inspect(target, subject) {
  const data = await readRows(target.db, subject);
  const result = check(data, await keys(target.bucket, subject));
  requireOk(result.objectsChecked && result.findings.length === 0);
  for (const f of data.files) {
    const object = await target.bucket.get(fileKey(f));
    requireOk(object && object.size === f.bytes);
    verifyBytes(f, await object.arrayBuffer());
  }
  return fingerprint(data);
}

export async function restore(target, source, data, control) {
  const { mark = () => {} } = target;
  mark('ACCOUNT');
  const subject = data.account_storage[0].user_id;
  const live = control !== undefined;
  requireOk(!live || control !== subject && /^usr_[\w-]+$/.test(control));
  requireOk(fingerprint(selectAccount(data, subject)) === fingerprint(data));
  mark('SCHEMA');
  const columns = await schema(target.db, live);
  mark('BATCH_PLAN');
  const plan = planRows(data, columns);
  mark('TARGET_EMPTY');
  const scope = live ? subject : undefined;
  const before = await readRows(target.db, scope);
  requireOk(tables.every(t => before[t].length === 0) && !(await keys(target.bucket, scope)).length);
  mark('CONTROL_BEFORE');
  if (live) {
    const b = await readRows(target.db, control);
    requireOk(b.account_storage.length === 1 && b.files.length > 0);
  }
  const witness = live && await inspect(target, control);
  // R2 has no shared transaction with D1. Publish metadata only after byte readback.
  for (const f of data.files) {
    const key = fileKey(f);
    mark('SOURCE_BYTES');
    const bytes = await source(key);
    verifyBytes(f, bytes);
    mark('R2_CREATE');
    requireOk(await target.bucket.put(key, bytes, { onlyIf: new Headers({ 'If-None-Match': '*' }) }));
    mark('R2_READBACK');
    verifyBytes(f, await (await target.bucket.get(key)).arrayBuffer());
  }
  mark('D1_INSERT');
  await insertRows(target.db, plan);
  mark('VERIFY_ACCOUNT');
  await schema(target.db, live);
  requireOk(await inspect(target, scope) === fingerprint(data));
  if (live) {
    mark('VERIFY_CONTROL');
    requireOk(await inspect(target, control) === witness);
  }
  mark('DISPOSE');
}
