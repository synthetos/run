import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha } from './files-fixture.mjs';
import { selectAccount, verifyBytes } from '../account/verify.mjs';
const hash = sha('abc'), token = 'a'.repeat(32);
function fixture(user_id) {
  const identity = { user_id, kind: 'tool', id: 'shared' };
  return {
    account_storage: [{ user_id, used_bytes: 7, limit_bytes: 100 }],
    records: [{ ...identity, head_rev: 2, archived_at: 10 }],
    record_revisions: [1, 2].map(rev => ({ ...identity, rev, parent_rev: rev - 1 || null,
      content_json: '{}', content_sha256: sha('{}'), content_bytes: 2 })),
    files: [{ user_id, sha256: hash, token, state: 'ready', bytes: 3 }],
    changes: [],
  };
}

test('subjects can share ids, tokens and hashes without mixing', () => {
  const a = fixture('usr_a'), b = fixture('usr_b');
  const both = Object.fromEntries(Object.keys(a).map(k => [k, [...b[k], ...a[k]]]));
  assert.deepEqual(selectAccount(both, 'usr_a'), a);
  assert.throws(() => selectAccount(both, 'usr_c'));
  assert.throws(() => verifyBytes(a.files[0], Buffer.from('abd')));
  assert.throws(() => verifyBytes(a.files[0], Buffer.from('ab')));
});

test('reject incomplete archived history, changed JSON, unsettled files and bad quotas', () => {
  for (const corrupt of [
    a => { a.record_revisions.shift(); a.account_storage[0].used_bytes -= 2; },
    a => a.records[0].head_rev = 1,
    a => a.record_revisions[0].content_json = '[]',
    a => a.files[0].state = 'pending',
    a => a.account_storage[0].used_bytes++,
  ]) {
    const a = fixture('usr_a');
    corrupt(a);
    assert.throws(() => selectAccount(a, 'usr_a'));
  }
});
