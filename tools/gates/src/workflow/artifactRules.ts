import type { AddFinding, Flag } from './policyTypes.ts';
import { jobBlock, listValue, type Job } from './workflowSyntax.ts';

/** The bundle scan target each ci.yml job must use (`bundle-scan-target`, P1-00). No other job runs the scan. */
export const BUNDLE_SCAN_TARGETS: Readonly<Record<string, string>> = {
  build: 'staging',
  'deploy-staging': 'staging',
  'deploy-production': 'production',
};

/** The build job's outputs: one sha256 per artifact file, each set by its `digests` step. */
export const ARTIFACT_DIGESTS: Readonly<Record<string, string>> = {
  'run-web-tar': 'artifact/run-web.tar',
  'run-web-manifest': 'artifact/run-web.sha256',
  'run-worker-tar': 'artifact/run-worker.tar',
  'run-worker-manifest': 'artifact/run-worker.sha256',
};

/** The env a consumer's check step takes the digests from (key: env name, value: build output). */
export const DIGEST_ENV: Readonly<Record<string, string>> = {
  RUN_WEB_TAR_SHA256: 'run-web-tar',
  RUN_WEB_MANIFEST_SHA256: 'run-web-manifest',
  RUN_WORKER_TAR_SHA256: 'run-worker-tar',
  RUN_WORKER_MANIFEST_SHA256: 'run-worker-manifest',
};

/** The line that checks the downloaded files. */
export const DIGEST_CHECK = 'sha256sum --check --strict artifact-digests.txt';

/** Jobs that download the artifact, and the first line after which the check would be too late. */
export const ARTIFACT_CONSUMERS: Readonly<Record<string, RegExp>> = {
  e2e: /tar -xf artifact\//,
  'e2e-fake-serial-shard': /tar -xf artifact\//,
  attest: /uses:\s*actions\/attest-build-provenance@/,
  'deploy-staging': /gh attestation verify|tar -xf artifact\//,
  'deploy-production': /gh attestation verify|tar -xf artifact\//,
};

/**
 * ci.yml: every bundle scan names the target fixed for its job, the jobs in
 * BUNDLE_SCAN_TARGETS each scan, and no other job does (`bundle-scan-target`,
 * P1-00).
 */
export function checkBundleScanTargets(jobs: readonly Job[], add: AddFinding): void {
  const flag = (line: number, message: string): void => add(line, 'bundle-scan-target', message);
  for (const job of jobs) {
    const expected = BUNDLE_SCAN_TARGETS[job.name];
    const scans = job.lines.filter((l) => l.text.includes('tools/gates/src/bundle/cli.ts'));
    if (expected === undefined) {
      for (const l of scans) flag(l.no, `job '${job.name}' may not run the bundle scan (only ${Object.keys(BUNDLE_SCAN_TARGETS).join(', ')})`);
      continue;
    }
    if (scans.length === 0) flag(job.line, `job '${job.name}' must run the bundle scan with --target ${expected}`);
    for (const l of scans) {
      const tokens = l.text.replace(/^(?:-\s+)?run:\s*/, '').split(/\s+/);
      const at = tokens.findIndex((t) => t.endsWith('tools/gates/src/bundle/cli.ts'));
      if (tokens[at + 1] !== '--target' || tokens[at + 2] !== expected || tokens.filter((t) => t.startsWith('--target')).length !== 1) {
        flag(l.no, `job '${job.name}' must run the bundle scan as 'bundle/cli.ts --target ${expected} <dir>'`);
      }
    }
  }
}

/** ci.yml: the build job publishes the artifact digests and every consumer checks them (`artifact-digest`). */
export function checkArtifactDigests(jobs: readonly Job[], add: AddFinding): void {
  const flag = (line: number, message: string): void => add(line, 'artifact-digest', message);
  const build = jobs.find((j) => j.name === 'build');
  if (build !== undefined) checkBuildDigests(build, flag);
  for (const [name, tooLate] of Object.entries(ARTIFACT_CONSUMERS)) {
    const job = jobs.find((j) => j.name === name);
    if (job === undefined) continue;
    if (!listValue(job, 'needs').includes('build')) flag(job.line, `job '${name}' must need build (it checks the artifact against the build job's digests)`);
    const download = job.lines.find((l) => /uses:\s*actions\/download-artifact@/.test(l.text));
    const check = job.lines.find((l) => l.inBlock && l.text === DIGEST_CHECK && (download === undefined || l.no > download.no));
    if (check === undefined) {
      flag(job.line, `job '${name}' must run '${DIGEST_CHECK}' after it downloads the artifact`);
      continue;
    }
    const late = job.lines.find((l) => l.no > (download?.no ?? 0) && tooLate.test(l.text));
    if (late !== undefined && late.no < check.no) flag(late.no, `job '${name}' must check the artifact digests before it uses the artifact`);
    for (const [env, output] of Object.entries(DIGEST_ENV)) {
      const want = `${env}: \${{ needs.build.outputs.${output} }}`;
      const line = job.lines.find((l) => !l.inBlock && l.text === want);
      if (line === undefined || line.no > check.no || (download !== undefined && line.no < download.no)) {
        flag(job.line, `job '${name}' must pass ${want} to its digest check step`);
      }
    }
  }
}

function checkBuildDigests(build: Job, flag: Flag): void {
  const outputs = jobBlock(build, 'outputs').filter((l) => !l.inBlock);
  const upload = build.lines.find((l) => /uses:\s*actions\/upload-artifact@/.test(l.text));
  const digestsStep = build.lines.find((l) => l.text.replace(/^-\s+/, '') === 'id: digests');
  if (digestsStep === undefined) flag(build.line, "the build job must have a step with 'id: digests' that writes the artifact digests to $GITHUB_OUTPUT");
  for (const [name, file] of Object.entries(ARTIFACT_DIGESTS)) {
    if (!outputs.some((l) => l.indent === 6 && l.text === `${name}: \${{ steps.digests.outputs.${name} }}`)) {
      flag(build.line, `the build job must output ${name}: \${{ steps.digests.outputs.${name} }}`);
    }
    const writes = build.lines.find((l) => l.inBlock && l.text === `echo "${name}=$(sha256sum ${file} | cut -d' ' -f1)"`);
    if (writes === undefined || digestsStep === undefined || writes.no < digestsStep.no) {
      flag(build.line, `the digests step must write ${name} from sha256sum ${file}`);
    } else if (upload !== undefined && writes.no > upload.no) {
      flag(writes.no, 'the digests must be recorded before the artifact is uploaded');
    }
  }
}
