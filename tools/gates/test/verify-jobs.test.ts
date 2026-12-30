import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { listValue } from '../src/workflow/workflowSyntax.ts';
import { checkWorkflow, readJobs, readLines } from '../src/workflow/policy.ts';
import { REPO_ROOT } from './scratch.ts';

const ci = readFileSync(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
const matrix = 'group: [workspace, rules, layers, serial, review, computed, gates]';

const original = checkWorkflow('ci.yml', ci);

it('accepts the complete verification graph', () => {
  expect(original).toEqual([]);
});

it.each([
  ['static condition', 'name: verify-static', 'name: verify-static\n    if: false'],
  ['static command', 'run: pnpm lint', 'run: true'],
  ['extra static step', 'run: pnpm deps', 'run: pnpm deps\n      - run: echo extra'],
  ['unit condition', '  verify-unit:\n', '  verify-unit:\n    if: false\n'],
  ['missing group', matrix, matrix.replace('computed, ', '')],
  ['matrix override', matrix, matrix + '\n        exclude: [{group: gates}]'],
  ['fail fast', 'fail-fast: false', 'fail-fast: true'],
  ['wrong group env', 'GROUP: ${{ matrix.group }}', 'GROUP: gates'],
  ['inline expression', 'case "$GROUP"', 'case "${{ matrix.group }}"'],
  ['ignored failure', 'name: Unit tests', 'name: Unit tests\n        continue-on-error: true'],
  ['missing coverage', 'pnpm -r --filter', 'echo --filter'],
  ['missing backup tests', 'node --test ../backups', 'echo ../backups'],
  ['missing pin', 'test/acceptance.test.ts', 'test/skip.test.ts'],
  ['missing edge', 'needs: [verify-static, verify-unit]', 'needs: [verify-static]'],
  ['wrong aggregate name', 'name: verify\n', 'name: partial\n'],
  ['conditional aggregate', 'if: always()', 'if: success()'],
  ['missing always', '    if: always()\n', ''],
  ['extra aggregate step', 'name: Require both', 'run: true\n      - name: Require both'],
  ...['STATIC', 'UNIT'].flatMap(job => ['failure', 'skipped', 'cancelled'].map(result => [
    job + ' accepts ' + result, '"$' + job + '_RESULT" = success', '"$' + job + '_RESULT" = ' + result,
  ])),
])('rejects verify drift: %s', (_, from, to) => {
  expect(ci.includes(from!)).toBe(true);
  expect(original.map(f => f.rule)).not.toContain('verify-job');
  expect(checkWorkflow('ci.yml', ci.replace(from!, to!)).map(f => f.rule)).toContain('verify-job');
});

function testedPaths(filters: string[]): string[] {
  const paths = JSON.parse(execFileSync('corepack', ['pnpm', '-r', ...filters, 'list', '--depth=-1', '--json'], {
    cwd: REPO_ROOT, encoding: 'utf8',
  })) as { path: string }[];
  return paths.map(({ path }) => relative(REPO_ROOT, path)).filter(path => {
    if (!path) return false;
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, path, 'package.json'), 'utf8'));
    return Boolean(pkg.scripts?.test);
  });
}

it('assigns every workspace test script once and pins the gate script being partitioned', () => {
  const workspace = [
    'apps/cli', 'apps/web', 'packages/advisor', 'packages/contracts', 'packages/flasher', 'packages/gcode',
    'packages/gcode-view', 'packages/library', 'packages/machine', 'packages/pendant-wire', 'packages/protocol', 'packages/provenance',
    'packages/safety', 'packages/schema', 'packages/testkit', 'packages/wiring', 'tools/e2e', 'workers/run', 'workers/run-data',
  ];
  expect(testedPaths([]).sort()).toEqual([...workspace, 'tools/gates'].sort());
  expect(testedPaths(['--filter', '!synthetos-run', '--filter', '!@synthetos/gates']).sort()).toEqual(workspace);
  const gates = JSON.parse(readFileSync(join(REPO_ROOT, 'tools/gates/package.json'), 'utf8'));
  expect(gates.name).toBe('@synthetos/gates');
  expect(gates.scripts.test).toBe('vitest run && node --test ../backups/test/*.test.mjs ../backups/local-d1.test.mjs');
  expect(ci).toContain("workspace) pnpm -r --filter '!synthetos-run' --filter '!@synthetos/gates' test ;;");
});

const jobs = readJobs(readLines(ci));
const unit = jobs.find(job => job.name === 'verify-unit')!;

it('runs each dedicated gate file once and excludes exactly those files from the remainder', () => {
  const groups = unit.lines.find(l => l.text.startsWith('group: ['))!.text.slice(8, -1).split(', ');
  const branches = unit.lines.flatMap(l => /^([a-z]+)\)/.exec(l.text)?.[1] ?? []);
  expect(branches).toEqual(groups);
  const files = unit.lines.flatMap(l => /vitest run (test\/\S+\.test\.ts) ;;$/.exec(l.text)?.[1] ?? []);
  expect(new Set(files).size).toBe(groups.length - 2);
  const excludes = unit.lines.find(l => l.text.startsWith('pnpm exec vitest run --exclude'))!.text.split(' --exclude ').slice(1);
  expect(excludes.sort()).toEqual(files.sort());
  for (const file of files) expect(readFileSync(join(REPO_ROOT, 'tools/gates', file), 'utf8')).not.toBe('');
});

it('requires both successes and keeps all three downstream jobs behind verify', () => {
  const verify = jobs.find(job => job.name === 'verify')!;
  const command = verify.lines.find(l => l.text.startsWith('run: '))!.text.slice(5);
  const statuses = ['success', 'failure', 'cancelled', 'skipped', ''];
  for (const STATIC_RESULT of statuses) {
    for (const UNIT_RESULT of statuses) {
      const result = spawnSync('sh', ['-c', command], { env: { STATIC_RESULT, UNIT_RESULT } });
      expect(result.status).toBe(STATIC_RESULT === 'success' && UNIT_RESULT === 'success' ? 0 : 1);
    }
  }
  for (const id of ['attest', 'deploy-staging', 'deploy-production']) {
    expect(listValue(jobs.find(job => job.name === id)!, 'needs')).toContain('verify');
  }
});
