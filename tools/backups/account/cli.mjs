import { fileURLToPath } from 'node:url';
import { appendFileSync, realpathSync } from 'node:fs';
import { request, reader, load, validAlias } from './source.mjs';
import { requireOk, fingerprint, sha } from './verify.mjs';
import { isolated, pinned } from './preview.mjs';
import { restore } from './restore.mjs';
import { staging } from './staging.mjs';

export async function main(env, mode, services = {}) {
  if (!env.GITHUB_STEP_SUMMARY) throw Error('Missing step summary path');
  let code = 'DISPATCH';
  const mark = phase => { code = phase; };
  const summary = text => appendFileSync(env.GITHUB_STEP_SUMMARY, text + '\n');
  try {
    await execute(env, mode, services, { mark, summary });
  } catch (error) {
    // Never copy provider errors, SQL, identifiers or arbitrary input into the summary.
    const alias = validAlias(env.ALIAS) ? ' (' + env.ALIAS + ')' : '';
    summary('Restore failed: ' + code + alias + '.');
    throw error;
  }
}

async function execute(env, mode, services, { mark, summary }) {
  const { load: loadArchive = load, reader: mirror = reader, isolated: preview = isolated, staging: promote = staging } = services;
  requireOk(env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_EVENT_NAME === 'workflow_dispatch');
  mark('INPUT');
  const key = request(env.ALIAS, env.SNAPSHOT, env.TICKET);
  if (mode === 'plan') {
    mark('OUTPUT');
    summary('Staging only. ' + env.TICKET + ' / ' + env.ALIAS + ' / ' + env.SNAPSHOT + ' at ' + env.GITHUB_SHA +
      '. Preview uses disposable runner storage. Promotion requires a separate approval.');
    return;
  }
  requireOk(mode === 'preview' || mode === 'promote');
  mark('CATALOG');
  const entries = JSON.parse(env.RESTORE_CATALOG).filter(e => e.alias === env.ALIAS && e.sql.key === key && e.ticket === env.TICKET);
  requireOk(entries.length === 1);
  const entry = entries[0];
  mark('ARCHIVE');
  const { data, source } = await loadArchive(entry, key, mirror(env.CLOUDFLARE_ACCOUNT_ID, env.MIRROR_TOKEN));
  const receipt = sha(JSON.stringify([env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT, env.GITHUB_SHA,
    env.TICKET, env.ALIAS, key, entry.digest, entry.control, fingerprint(data)]));
  // Rebuild on the second runner. Nothing private passes between jobs.
  const phase = name => check => mark(name + ':' + check);
  mark('PREVIEW:SETUP');
  await preview(pinned, target => restore({ ...target, mark: phase('PREVIEW') }, source, data));
  mark('PREVIEW:OUTPUT');
  if (mode === 'preview') {
    appendFileSync(env.GITHUB_OUTPUT, 'receipt=' + receipt + '\n');
  } else {
    mark('RECEIPT');
    requireOk(receipt === env.APPROVED_RECEIPT);
    mark('STAGING:SETUP');
    await promote(env, target => restore({ ...target, mark: phase('STAGING') }, source, data, entry.control));
    mark('STAGING:OUTPUT');
  }
  summary(mode + ' verified. ' + Object.entries(data).map(([k, rows]) => k + ' ' + rows.length).join(', ') +
    '. All file hashes matched. Preview disposed.');
}
function isEntry(path) {
  if (!path) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(path);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

if (isEntry(process.argv[1])) {
  main(process.env, process.argv[2]).catch(() => { process.exitCode = 1; });
}
