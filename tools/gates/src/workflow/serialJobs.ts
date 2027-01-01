import type { AddFinding } from './policyTypes.ts';
import { jobScalar, readLines, type Job, type Line } from './workflowSyntax.ts';

// As with mutationJob, pin the executable shape. An extra step, shell override,
// skipped check or matrix override could otherwise turn a partial run green.
const SHARD = [
  "    name: e2e-fake-serial-shard (${{ matrix.shard }}/8)",
  "    needs: [build]",
  "    strategy:",
  "      fail-fast: false",
  "      matrix:",
  "        shard: [1, 2, 3, 4, 5, 6, 7, 8]",
  "    runs-on: ubuntu-24.04",
  "    timeout-minutes: 20",
  "    permissions:",
  "      contents: read",
  "    steps:",
  "      - name: Check out",
  "        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
  "        with:",
  "          persist-credentials: false",
  "      - name: Set up Node.js",
  "        uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1",
  "        with:",
  "          node-version-file: .nvmrc",
  "          package-manager-cache: false",
  "      - name: Enable pnpm through Corepack (version and hash from packageManager)",
  "        run: corepack enable",
  "      - name: Install (frozen lockfile, no install scripts)",
  "        run: pnpm install --frozen-lockfile --ignore-scripts",
  "      - name: Install Chromium for Playwright (version pinned by the lockfile)",
  "        run: pnpm --filter @synthetos/e2e exec playwright install --with-deps chromium",
  "      - name: Build the fake-serial test artifact",
  "        run: pnpm build:fake-serial",
  "      - name: Download the artifact",
  "        uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333",
  "        with:",
  "          name: run-web",
  "          path: artifact",
  "      - name: Check the downloaded artifact is the bytes the build job produced",
  "        env:",
  "          RUN_WEB_TAR_SHA256: ${{ needs.build.outputs.run-web-tar }}",
  "          RUN_WEB_MANIFEST_SHA256: ${{ needs.build.outputs.run-web-manifest }}",
  "          RUN_WORKER_TAR_SHA256: ${{ needs.build.outputs.run-worker-tar }}",
  "          RUN_WORKER_MANIFEST_SHA256: ${{ needs.build.outputs.run-worker-manifest }}",
  "        run: |",
  "          set -euo pipefail",
  "          for d in \"$RUN_WEB_TAR_SHA256\" \"$RUN_WEB_MANIFEST_SHA256\" \"$RUN_WORKER_TAR_SHA256\" \"$RUN_WORKER_MANIFEST_SHA256\"; do",
  "            if ! printf '%s' \"$d\" | grep -Eq '^[0-9a-f]{64}$'; then",
  "              echo \"::error::a build digest is missing or malformed\"",
  "              exit 1",
  "            fi",
  "          done",
  "          {",
  "            printf '%s  artifact/run-web.tar\\n' \"$RUN_WEB_TAR_SHA256\"",
  "            printf '%s  artifact/run-web.sha256\\n' \"$RUN_WEB_MANIFEST_SHA256\"",
  "            printf '%s  artifact/run-worker.tar\\n' \"$RUN_WORKER_TAR_SHA256\"",
  "            printf '%s  artifact/run-worker.sha256\\n' \"$RUN_WORKER_MANIFEST_SHA256\"",
  "          } > artifact-digests.txt",
  "          sha256sum --check --strict artifact-digests.txt",
  "      - name: Extract and verify the production site against its manifest",
  "        run: |",
  "          mkdir site",
  "          tar -xf artifact/run-web.tar -C site",
  "          node tools/gates/src/repro/cli.ts verify site artifact/run-web.sha256",
  "      - name: The test artifact differs from the attested artifact only in the transport seam chunk",
  "        run: node tools/gates/src/artifact/diff-cli.ts site apps/web/dist-fake-serial",
  "      - name: Playwright fake-serial suite against wrangler dev serving the test artifact",
  "        env:",
  "          SHARD: ${{ matrix.shard }}",
  '          PWTEST_SHARD_WEIGHTS: "4:3:4:6:6:7:7:5"',
  '        run: pnpm --filter @synthetos/e2e e2e:fake-serial --shard="$SHARD/8"',
].join('\n');

const AGGREGATE = [
  "    name: e2e-fake-serial",
  "    needs: [e2e-fake-serial-shard]",
  "    if: always()",
  "    runs-on: ubuntu-24.04",
  "    timeout-minutes: 5",
  "    permissions:",
  "      contents: read",
  "    steps:",
  "      - name: Require every fake-serial shard to succeed",
  "        env:",
  "          SHARD_RESULT: ${{ needs.e2e-fake-serial-shard.result }}",
  "        run: test \"$SHARD_RESULT\" = success",
].join('\n');

function shape(lines: readonly Line[]): string {
  return JSON.stringify(lines.filter(l => l.text !== '').map(l => [l.indent, l.inBlock, l.text]));
}

function checkWeights(lines: readonly Line[], add: AddFinding): void {
  // The exact job shape below fixes the location and values. Reject overrides elsewhere too.
  const weights = lines.filter(line => line.text.includes('PWTEST_SHARD_WEIGHTS'));
  const values = weights[0]?.text.match(/^PWTEST_SHARD_WEIGHTS: "([\d:]+)"$/)?.[1];
  if (weights.length !== 1 || values?.split(':').length !== 8) {
    add(weights[0]?.no ?? 1, 'fake-serial-job', "'e2e-fake-serial-shard' needs eight weights on its test step only");
  }
}

export function checkSerialJobs(lines: readonly Line[], jobs: readonly Job[], add: AddFinding): void {
  checkWeights(lines, add);
  for (const [id, expected] of [['e2e-fake-serial-shard', SHARD], ['e2e-fake-serial', AGGREGATE]] as const) {
    const matches = jobs.filter(j => j.name === id);
    const job = matches[0];
    if (matches.length !== 1 || !job || shape(job.lines) !== shape(readLines(expected))) {
      add(job?.line ?? 1, 'fake-serial-job', `'${id}' must match the reviewed eight-shard workflow in serialJobs.ts`);
    }
  }
  // A status function such as always() would bypass the implicit success check.
  const attest = jobs.find(j => j.name === 'attest');
  if (attest && (jobScalar(attest, 'needs')?.value !== '[verify, build, e2e-fake-serial]' ||
      jobScalar(attest, 'if')?.value !== "github.event_name == 'push' && github.ref == 'refs/heads/main'")) {
    add(attest.line, 'deploy-gate', 'attestation must wait for the successful fake-serial aggregate on main pushes');
  }
}
