import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPO_ROOT } from './scratch.ts';

function run(command: string, data: unknown, ...args: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'previous-'));
  try {
    const file = join(dir, 'input.json');
    writeFileSync(file, JSON.stringify(data));
    const cli = join(REPO_ROOT, 'tools/gates/src/deploy/previous-cli.ts');
    const result = spawnSync(process.execPath, [cli, command, file, ...args], { encoding: 'utf8' });
    return [result.status, result.stdout, result.stderr];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const sha = 'a'.repeat(40);
const created_at = '2026-11-01T12:00:00Z';
const build = { id: 9, head_branch: 'main', event: 'push', path: '.github/workflows/ci.yml', repository: { id: 1 }, head_repository: { id: 1 }, head_sha: sha, created_at };

it('prints just the selected run and nothing for an empty list', () => {
  const artifact = { name: 'run-deployed-production', expired: false, created_at, workflow_run: { id: 8, repository_id: 1, head_repository_id: 1, head_branch: 'main' } };
  expect(run('select', { artifacts: [artifact] }, 'production', '1')).toEqual([0, '8\n', '']);
  expect(run('select', { artifacts: [] }, 'production', '1')).toEqual([0, '', '']);
  expect(run('select-build', { workflow_runs: [build] }, sha, '1')).toEqual([0, '9\n', '']);
  expect(run('select-build', { workflow_runs: [] }, sha, '1')).toEqual([0, '', '']);
  expect(run('commits', { version: 1, env: 'production', assets: {} })).toEqual([0, '', '']);
});

it('accepts a trusted run silently and prints all refusals in order', () => {
  expect(run('check-run', build, '9', '1')).toEqual([0, '', '']);
  expect(run('check-run', { ...build, event: 'manual' }, '2', '1')).toEqual([1, '', "previous deployment: refused\n  run id 9 is not 2\n  event is 'manual', not 'push'\n"]);
});

it('checks argument counts before the environment and checks run id before repository id', () => {
  const usage = 'usage: previous-cli.ts select <artifacts.json> <env> <repo-id> | check-run <run.json> <run-id> <repo-id> | commits <retention.json> | select-build <runs.json> <commit> <repo-id>\n';
  for (const cmd of ['select', 'check-run', 'commits', 'select-build', 'unknown']) {
    expect(run(cmd, {}, 'bad')).toEqual([2, '', usage]);
  }
  const fail = (why: string) => [2, '', `previous deployment: could not run: ${why}\n`];
  expect(run('select', {}, 'bad', '0')).toEqual(fail('unknown environment'));
  expect(run('check-run', {}, '0', '0')).toEqual(fail('run id must be a positive integer'));
  expect(run('check-run', {}, '1', '01')).toEqual(fail('repository id must be a positive integer'));
});
