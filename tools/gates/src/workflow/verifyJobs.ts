import type { AddFinding } from './policyTypes.ts';
import { readLines, type Job, type Line } from './workflowSyntax.ts';

// Pin each complete job, including the partition and success-only aggregate.
// Keep the expected body independent of the workflow read by the gate.
const SETUP = [
  "    runs-on: ubuntu-24.04",
  "    timeout-minutes: 60",
  "    permissions:",
  "      contents: read",
  "    steps:",
  "      - name: Check out",
  "        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
  "        with:",
  "          persist-credentials: false",
  "          fetch-depth: 0",
  "      - name: Set up Node.js",
  "        uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1",
  "        with:",
  "          node-version-file: .nvmrc",
  "          package-manager-cache: false",
  "      - name: Enable pnpm through Corepack (version and hash from packageManager)",
  "        run: corepack enable",
  "      - name: Install (frozen lockfile, no install scripts)",
  "        run: pnpm install --frozen-lockfile --ignore-scripts",
];

const STATIC = [
  "    name: verify-static",
  ...SETUP,
  "      - name: Typecheck",
  "        run: pnpm -r typecheck",
  "      - name: Lint",
  "        run: pnpm lint",
  "      - name: Unused files, exports and dependencies",
  "        run: pnpm unused",
  "      - name: Dependency boundaries",
  "        run: pnpm deps",
  "      - name: Licences",
  "        run: pnpm licence",
  "      - name: CI policy (workflows, CODEOWNERS, PR template)",
  "        run: pnpm ci-policy",
];

const UNIT = [
  "    name: verify-unit (${{ matrix.group }})",
  "    strategy:",
  "      fail-fast: false",
  "      matrix:",
  "        group: [workspace, rules, layers, serial, review, computed, gates]",
  ...SETUP,
  "      - name: Install pinned Wrangler for the account restore tests",
  "        run: pnpm --dir ci/deploy-toolchain install --frozen-lockfile --ignore-scripts",
  "      - name: Unit tests",
  "        env:",
  "          GROUP: ${{ matrix.group }}",
  "        run: |",
  "          set -euo pipefail",
  "          case \"$GROUP\" in",
  "            workspace) pnpm -r --filter '!synthetos-run' --filter '!@synthetos/gates' test ;;",
  "            rules) pnpm --filter @synthetos/gates exec vitest run test/acceptance.test.ts ;;",
  "            layers) pnpm --filter @synthetos/gates exec vitest run test/layers-acceptance.test.ts ;;",
  "            serial) pnpm --filter @synthetos/gates exec vitest run test/serial-access.test.ts ;;",
  "            review) pnpm --filter @synthetos/gates exec vitest run test/review-gates-acceptance.test.ts ;;",
  "            computed) pnpm --filter @synthetos/gates exec vitest run test/computed-access.test.ts ;;",
  "            gates)",
  "              cd tools/gates",
  "              pnpm exec vitest run --exclude test/acceptance.test.ts --exclude test/layers-acceptance.test.ts --exclude test/serial-access.test.ts --exclude test/review-gates-acceptance.test.ts --exclude test/computed-access.test.ts",
  "              node --test ../backups/test/*.test.mjs ../backups/local-d1.test.mjs",
  "              ;;",
  "            *) exit 1 ;;",
  "          esac",
];

const AGGREGATE = [
  "    name: verify",
  "    needs: [verify-static, verify-unit]",
  "    if: always()",
  "    runs-on: ubuntu-24.04",
  "    timeout-minutes: 5",
  "    permissions:",
  "      contents: read",
  "    steps:",
  "      - name: Require both static checks and every unit group to succeed",
  "        env:",
  "          STATIC_RESULT: ${{ needs.verify-static.result }}",
  "          UNIT_RESULT: ${{ needs.verify-unit.result }}",
  "        run: test \"$STATIC_RESULT\" = success && test \"$UNIT_RESULT\" = success",
];

function shape(lines: readonly Line[]): string {
  return JSON.stringify(lines.filter(l => l.text !== '').map(l => [l.indent, l.inBlock, l.text]));
}

export function checkVerify(jobs: readonly Job[], add: AddFinding): void {
  for (const [id, expected] of [['verify-static', STATIC], ['verify-unit', UNIT], ['verify', AGGREGATE]] as const) {
    const matches = jobs.filter(job => job.name === id);
    const job = matches[0];
    if (matches.length !== 1 || !job || shape(job.lines) !== shape(readLines(expected.join('\n')))) {
      add(job?.line ?? 1, 'verify-job', `'${id}' must match the reviewed verification jobs in verifyJobs.ts`);
    }
  }
}
