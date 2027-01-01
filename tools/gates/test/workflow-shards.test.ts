import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkWorkflow, parseConjunction, readJobs, readLines } from '../src/workflow/policy.ts';
import { jobScalar, listValue } from '../src/workflow/workflowSyntax.ts';
import { REPO_ROOT } from './scratch.ts';

const ci = readFileSync(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
const shard = 'e2e-fake-serial-shard';
const aggregate = 'e2e-fake-serial';

function change(job: string, from: string, to: string): string {
  const start = ci.indexOf(`\n  ${job}:\n`);
  expect(start).toBeGreaterThan(0);
  const tail = ci.slice(start + 1);
  const section = tail.split(/\n  [\w-]+:\n/)[0]!;
  expect(section).toContain(from);
  return ci.slice(0, start + 1) + tail.replace(from, to);
}

describe('fake serial gates', () => {
  it('accepts the reviewed workflow', () => {
    expect(checkWorkflow('ci.yml', ci)).toEqual([]);
  });

  it.each([
    ['missing shard job', 'e2e-fake-serial-shard:', 'other-job:'],
    ['build dependency', 'needs: [build]', 'needs: [verify]'],
    ['conditional', 'strategy:', 'if: success()\n    strategy:'],
    ['job tolerance', 'strategy:', 'continue-on-error: true\n    strategy:'],
    ['step tolerance', 'run: pnpm build:', 'continue-on-error: true\n        run: pnpm build:'],
    ['skipped diff', 'run: node tools/gates/src/artifact', 'if: false\n        run: node tools/gates/src/artifact'],
    ['digest', 'sha256sum --check --strict', 'echo'],
    ['manifest', 'verify site', 'verify wrong'],
    ['seam', 'diff-cli.ts', 'other.ts'],
    ['missing shard', '[1, 2, 3, 4, 5, 6, 7, 8]', '[1, 2, 4, 5, 6, 7, 8]'],
    ['duplicate shard', '[1, 2, 3, 4, 5, 6, 7, 8]', '[1, 2, 3, 4, 5, 6, 7, 7]'],
    ['exclude', 'matrix:', 'matrix:\n        exclude: [{shard: 2}]'],
    ['include', 'matrix:', 'matrix:\n        include: [{shard: 9}]'],
    ['fail fast', 'fail-fast: false', 'fail-fast: true'],
    ['denominator', '--shard="$SHARD/8"', '--shard="$SHARD/7"'],
    ['fixed shard', '--shard="$SHARD/8"', '--shard=1/8'],
    ['missing weights', 'PWTEST_SHARD_WEIGHTS: "4:3:4:6:6:7:7:5"', ''],
    ['wrong weight count', '4:3:4:6:6:7:7:5', '4:3:4:6:6:7:7'],
    ['longer timeout', 'timeout-minutes: 20', 'timeout-minutes: 21'],
    ['changed weights', '4:3:4:6:6:7:7:5', '1:1:1:1:1:1:1:1'],
    ['wrong env', 'SHARD: ${{ matrix.shard }}', 'SHARD: 1'],
    ['missing env', 'SHARD: ${{ matrix.shard }}', ''],
    ['command', 'e2e:fake-serial --', 'e2e:other --'],
    ['extra arguments', '--shard=', '--grep foo --shard='],
  ])('rejects shard change: %s', (_, from, to) => {
    expect(checkWorkflow('ci.yml', change(shard, from, to))).toContainEqual(
      expect.objectContaining({ rule: 'fake-serial-job', message: expect.stringContaining("'" + shard + "'") }),
    );
  });

  it.each([
    ['id', 'e2e-fake-serial:', 'other:'],
    ['name', 'name: e2e-fake-serial', 'name: other'],
    ['dependency', 'needs: [e2e-fake-serial-shard]', 'needs: [build]'],
    ['missing condition', 'if: always()', ''],
    ['other condition', 'if: always()', 'if: success()'],
    ['result', 'needs.e2e-fake-serial-shard.result', 'needs.build.result'],
    ['accept failure', '= success', '= success || test "$SHARD_RESULT" = failure'],
    ['accept skipped', '= success', '= success || test "$SHARD_RESULT" = skipped'],
    ['accept cancelled', '= success', '= success || test "$SHARD_RESULT" = cancelled'],
    ['ignore result', '= success', '= success || true'],
    ['checkout', 'steps:', 'steps:\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1'],
    ['secret', 'SHARD_RESULT:', 'TOKEN: ${{ secrets.KEY }}\n          SHARD_RESULT:'],
    ['permissions', 'contents: read', 'contents: write'],
    ['tolerance', 'steps:', 'continue-on-error: true\n    steps:'],
  ])('rejects aggregate change: %s', (_, from, to) => {
    expect(checkWorkflow('ci.yml', change(aggregate, from, to))).toContainEqual(
      expect.objectContaining({ rule: 'fake-serial-job', message: expect.stringContaining("'" + aggregate + "'") }),
    );
  });
});

it.each(['failure', 'cancelled', 'skipped', 'success'])('checks the aggregate shell for %s and downstream dependencies', result => {
  const jobs = readJobs(readLines(ci));
  const gate = jobs.find(j => j.name === aggregate)!;
  const command = gate.lines.find(l => l.text.startsWith('run: '))!.text.slice(5);
  expect(spawnSync('sh', ['-c', command], { env: { SHARD_RESULT: result } }).status).toBe(result === 'success' ? 0 : 1);
  for (const name of ['attest', 'deploy-staging', 'deploy-production']) {
    const job = jobs.find(j => j.name === name)!;
    expect(listValue(job, 'needs')).toContain(aggregate);
    // Plain conjunctions preserve Actions' implicit success() dependency check.
    expect(parseConjunction(jobScalar(job, 'if')!.value)).toBeDefined();
    for (const [from, to] of [[', e2e-fake-serial', ''], ['if: github', 'if: always() && github']] as const) {
      expect(checkWorkflow('ci.yml', change(name, from, to)).map(f => f.rule)).toContain('deploy-gate');
    }
  }
});

it('keeps weights confined to the fake-serial test step', () => {
  const env = 'PWTEST_SHARD_WEIGHTS: "4:3:4:6:6:7:7:5"';
  for (const source of [
    `env:\n  ${env}\n${ci}`,
    change('verify-static', 'run: pnpm lint', `env:\n          ${env}\n        run: pnpm lint`),
  ]) {
    expect(checkWorkflow('ci.yml', source).map(f => f.rule)).toContain('fake-serial-job');
  }
});

it('checks the installed Playwright CLI still reads the shard weights', () => {
  const e2e = createRequire(join(REPO_ROOT, 'tools/e2e/package.json'));
  const runner = createRequire(e2e.resolve('@playwright/test/package.json'));
  const root = dirname(runner.resolve('playwright/package.json'));
  const help = 'Check Playwright shard support, then re-measure and rebalance the fake-serial suite.';
  const cli = join(root, 'lib/cli/testActions.js');
  expect(existsSync(cli), help).toBe(true);
  expect(readFileSync(cli, 'utf8').includes('process.env.PWTEST_SHARD_WEIGHTS'), help).toBe(true);
});

it('keeps the matrix expression out of the shard shell', () => {
  const changed = change(shard, '--shard="$SHARD/8"', '--shard=${{ matrix.shard }}/8');
  expect(checkWorkflow('ci.yml', changed).map(f => f.rule)).toContain('expression-in-run');
});

it('does not allow the matrix expression in another job', () => {
  const changed = change('verify-static', 'pnpm lint', 'pnpm --filter @synthetos/e2e e2e:fake-serial --shard=${{ matrix.shard }}/6');
  expect(checkWorkflow('ci.yml', changed).map(f => f.rule)).toContain('expression-in-run');
});
