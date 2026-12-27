// Read Worker dumps as data. Never hand input statements to a SQL engine.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parse, check } from './account-data.mjs';
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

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
