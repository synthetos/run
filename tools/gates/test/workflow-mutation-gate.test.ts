/**
 * The mutation job: its pinned shape, its time limits and cache key, and the
 * rule that no job waits for it (it never holds up attestation or a deploy).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkWorkflow, DEPLOY_JOBS, evaluateConjunction, parseConjunction, readJobs, readLines } from '../src/workflow/policy.ts';
import { REPO_ROOT } from './scratch.ts';

const CI = readFileSync(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
const JOBS = readJobs(readLines(CI));
const TIMEOUT = "    timeout-minutes: ${{ github.event_name == 'pull_request' && 20 || 360 }}\n";
const HASHED = "hashFiles('pnpm-lock.yaml', 'packages/safety/stryker.config.json', 'packages/safety/vitest.stryker.config.ts')";

function mutate(source: string, from: string, to: string): string {
  expect(source.includes(from), `test fixture: '${from}' not found`).toBe(true);
  return source.replace(from, to);
}

const rules = (source: string): string[] => [...new Set(checkWorkflow('ci.yml', source).map((f) => f.rule))];
const needsOf = (name: string): string => JOBS.find(j => j.name === name)?.lines.find(l => l.indent === 4 && l.text.startsWith('needs:'))?.text ?? '';
const mutationJob = (): string => CI.split('\n  mutation:\n')[1]!.split('\n  build:\n')[0]!;

describe('mutation gate', () => {
  it('keeps the whole-score break threshold at 90', () => {
    const config = JSON.parse(readFileSync(join(REPO_ROOT, 'packages/safety/stryker.config.json'), 'utf8')) as { thresholds: { break: number }; mutate: string[] };
    expect(config.thresholds.break).toBe(90);
    expect(config.mutate).toEqual(['src/**/*.ts']);
  });

  it('allows 20 minutes on a pull request and 360 on nightly and manual runs', () => {
    expect(mutationJob()).toContain(TIMEOUT);
  });

  it('keys the results cache on the lockfile and the two configs only, under mutation-v2', () => {
    const keys = mutationJob().split('\n').filter(l => /^\s+(?:key: |mutation-v)/.test(l)).map(l => l.trim());
    expect(keys).toHaveLength(3);
    for (const key of keys) {
      expect(key).toMatch(/^(?:key: )?mutation-v2-\$\{\{ runner\.os \}\}-/);
      expect(key).toContain(HASHED);
      expect(key).not.toMatch(/SAFETY\.md|test-fixtures/);
    }
  });

  it('runs nightly at 06:00 UTC', () => {
    expect(CI).toContain("  schedule:\n    - cron: '0 6 * * *'\n");
  });

  it('keeps nightly and manual runs out of the main push concurrency group', () => {
    expect(CI).toContain('concurrency:\n  group: ci-${{ github.event_name }}-${{ github.ref }}\n');
  });

  it.each([
    ['inherited shell', 'jobs:\n', 'defaults:\n  run:\n    shell: echo {0}\njobs:\n'],
    ['inherited environment', 'jobs:\n', 'env:\n  NODE_OPTIONS: --require=./bypass.cjs\njobs:\n'],
    ['missing job', '  mutation:\n', '  renamed-mutation:\n'],
    ['conditional job', '    name: mutation\n', '    name: mutation\n    if: false\n'],
    ['conditional command', '      - name: Mutation testing (safety, whole-score 90% gate)\n', '      - name: Mutation testing (safety, whole-score 90% gate)\n        if: false\n'],
    ['shell override', '    name: mutation\n', '    name: mutation\n    defaults:\n      run:\n        shell: echo {0}\n'],
    ['extra step', '      - name: Restore mutation results (read-only)\n', '      - run: echo bypass\n      - name: Restore mutation results (read-only)\n'],
    ['ignored failure', 'reports/stryker-incremental.json --force\n', 'reports/stryker-incremental.json --force || true\n'],
    ['missing force', 'reports/stryker-incremental.json --force\n', 'reports/stryker-incremental.json\n'],
    ['missing incremental', 'mutation --incremental --incrementalFile', 'mutation --incrementalFile'],
    ['unsafe cache path', 'path: packages/safety/reports/stryker-incremental.json', 'path: packages/safety'],
    ['combined cache can save on PR', 'actions/cache/restore@', 'actions/cache@'],
    ['save on PR', "if: github.ref == 'refs/heads/main' && (github.event_name", "if: github.ref != '' && (github.event_name"],
    ['save after failure', "if: github.ref == 'refs/heads/main' && (github.event_name", "if: always() && github.ref == 'refs/heads/main' && (github.event_name"],
    ['no schedule', "  schedule:\n    - cron: '0 6 * * *'\n", ''],
    ['weekly schedule', "    - cron: '0 6 * * *'\n", "    - cron: '0 6 * * 0'\n"],
    ['no manual run', '  workflow_dispatch:\n', ''],
    ['unrestricted pushes', '  push:\n    branches: [main]\n', '  push:\n'],
    ['other branch pushes', '  push:\n    branches: [main]\n', '  push:\n    branches: [main, feature]\n'],
    ['push filter', '  push:\n', '  push:\n    paths: [packages/safety/**]\n'],
    ['timeout removed', TIMEOUT, ''],
    ['one long timeout', TIMEOUT, '    timeout-minutes: 360\n'],
    ['longer pull request timeout', TIMEOUT, TIMEOUT.replace('&& 20 ||', '&& 60 ||')],
    ['old cache prefix', 'key: mutation-v2-', 'key: mutation-v1-'],
    ['cache key hashes SAFETY.md', `${HASHED} }}-\${{ github.run_id }}`, `${HASHED.replace("')", "', 'SAFETY.md')")} }}-\${{ github.run_id }}`],
    ['cache key hashes fixtures', 'restore-keys: |\n            mutation-v2-${{ runner.os }}-${{ ' + HASHED, 'restore-keys: |\n            mutation-v2-${{ runner.os }}-${{ ' + HASHED.replace("')", "', 'test-fixtures/**')")],
  ])('rejects %s', (_label, from, to) => {
    expect(rules(mutate(CI, from, to))).toContain('mutation-job');
  });

  it.each(['attest', 'deploy-staging', 'deploy-production'])('%s does not wait for mutation', name => {
    const needs = needsOf(name);
    expect(needs).toMatch(/^needs: \[verify, build, /);
    expect(needs).not.toContain('mutation');
    expect(rules(mutate(CI, needs, needs.replace('verify, ', 'verify, mutation, ')))).toContain('mutation-job');
  });

  it('no job in ci.yml needs mutation', () => {
    expect(JOBS.filter(j => needsOf(j.name).includes('mutation')).map(j => j.name)).toEqual([]);
  });

  it.each(['schedule', 'workflow_dispatch'])('never deploys or attests on %s', event => {
    for (const job of JOBS.filter(j => [...DEPLOY_JOBS, 'attest'].includes(j.name))) {
      const condition = job.lines.find(l => l.indent === 4 && l.text.startsWith('if:'))?.text.slice(3).trim() ?? '';
      const terms = parseConjunction(condition);
      expect(terms).toBeDefined();
      expect(evaluateConjunction(terms ?? [], { 'github.event_name': event, 'github.ref': 'refs/heads/main', 'vars.RUN_DEPLOY_ENABLED': 'true' })).toBe(false);
    }
  });

  it('cannot introduce a secret or write permission to mutation', () => {
    expect(rules(mutate(CI, '    name: mutation\n', '    name: mutation\n    env:\n      TOKEN: ${{ secrets.ANY }}\n'))).toContain('secret-outside-deploy');
    expect(rules(mutate(CI, '    name: mutation\n', '    name: mutation\n    permissions: write-all\n'))).toContain('write-permission');
  });
});
