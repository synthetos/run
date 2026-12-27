import { pathToFileURL } from 'node:url';
import { appendFileSync } from 'node:fs';
import { request, reader, load } from './source.mjs';
import { requireOk, fingerprint, sha } from './verify.mjs';
import { isolated, pinned } from './preview.mjs';
import { restore } from './restore.mjs';
import { staging } from './staging.mjs';

export async function main(env, mode, services = {}) {
  const { load: loadArchive = load, reader: mirror = reader, isolated: preview = isolated, staging: promote = staging } = services;
  requireOk(env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_EVENT_NAME === 'workflow_dispatch');
  const key = request(env.ALIAS, env.SNAPSHOT, env.TICKET);
  const summary = text => appendFileSync(env.GITHUB_STEP_SUMMARY, text + '\n');
  if (mode === 'plan') {
    summary('Staging only. ' + env.TICKET + ' / ' + env.ALIAS + ' / ' + env.SNAPSHOT + ' at ' + env.GITHUB_SHA +
      '. Preview uses disposable runner storage. Promotion requires a separate approval.');
    return;
  }
  requireOk(mode === 'preview' || mode === 'promote');
  const entries = JSON.parse(env.RESTORE_CATALOG).filter(e => e.alias === env.ALIAS && e.sql.key === key && e.ticket === env.TICKET);
  requireOk(entries.length === 1);
  const entry = entries[0];
  const { data, source } = await loadArchive(entry, key, mirror(env.CLOUDFLARE_ACCOUNT_ID, env.MIRROR_TOKEN));
  const receipt = sha(JSON.stringify([env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT, env.GITHUB_SHA,
    env.TICKET, env.ALIAS, key, entry.digest, entry.control, fingerprint(data)]));
  // Rebuild on the second runner. Nothing private passes between jobs.
  await preview(pinned, target => restore(target, source, data));
  if (mode === 'preview') {
    appendFileSync(env.GITHUB_OUTPUT, 'receipt=' + receipt + '\n');
  } else {
    requireOk(receipt === env.APPROVED_RECEIPT);
    await promote(env, target => restore(target, source, data, entry.control));
  }
  summary(mode + ' verified. ' + Object.entries(data).map(([k, rows]) => k + ' ' + rows.length).join(', ') +
    '. All file hashes matched. Preview disposed.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env, process.argv[2]).catch(() => { process.exitCode = 1; });
}
