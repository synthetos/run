/**
 * Both deploys may include the GitHub releases key. Only the staging job
 * prepares and verifies the pendant subject key. Never print either value.
 *
 *   node tools/gates/src/deploy/releasesKey-cli.ts <secrets-file> [--staging]
 *   node tools/gates/src/deploy/releasesKey-cli.ts --verify-staging
 */
import { writeFileSync } from 'node:fs';
import { releasesSecrets } from './releasesKey.ts';
import { prepareStaging, verifyStaging } from './stagingSubject.ts';

const file = process.argv[2];
if (file==='--verify-staging' && process.argv.length===3) {
  await verifyStaging(process.env);
} else if (file && process.argv.length===4 && process.argv[3]==='--staging') {
  await prepareStaging(file,process.env);
} else if (!file || process.argv.length!==3 || file.startsWith('--')) {
  process.stderr.write('usage: releasesKey-cli.ts <secrets-file>\n');
  process.exit(2);
} else {
  writeReleases(file);
}
function writeReleases(file:string) {
  const body = releasesSecrets(process.env['RUN_GITHUB_RELEASES_TOKEN']);
  if (body === null) {
    process.stdout.write('releases key: none set; the Worker keeps its current key, if any\n');
  } else {
    writeFileSync(file, body, { mode: 0o600 });
    process.stdout.write('releases key: uploading with this deploy\n');
  }
}
