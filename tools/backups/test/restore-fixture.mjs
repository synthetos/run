import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { request } from '../account/source.mjs';

export const id = '11111111-1111-1111-1111-111111111111';
export function fixture(t) {
  const root = mkdtempSync(fileURLToPath(new URL('./.restore-', import.meta.url)));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const snapshot = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString();
  const entry = { alias: 'demo', ticket: 'OPS-1', subject: 'usr_a', control: 'usr_b', digest: 'a'.repeat(64),
    sql: { key: request('demo', snapshot, 'OPS-1') } };
  return {
    ALIAS: entry.alias, SNAPSHOT: snapshot, TICKET: entry.ticket, RESTORE_CATALOG: JSON.stringify([entry]),
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_SHA: '1234',
    GITHUB_RUN_ID: '100', GITHUB_RUN_ATTEMPT: '1', GITHUB_OUTPUT: join(root, 'output'),
    GITHUB_STEP_SUMMARY: join(root, 'summary'), RUNNER_TEMP: root, STAGING_DATABASE_ID: id,
    CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), MIRROR_TOKEN: 'fake',
  };
}
