import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkWorkflow } from '../src/workflow/policy.ts';
import { REPO_ROOT } from './scratch.ts';

const ci = readFileSync(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
const job = ci.split('\n  mutation:\n')[1]!.split('\n  build:\n')[0]!;
const condition = "github.event_name != 'pull_request' || steps.scope.outputs.run == 'true'";
const inputs = [
  'packages/safety/', 'packages/protocol/', 'packages/testkit/', 'SAFETY.md',
  'docs/safety/OLD-S.md', '.nvmrc', 'package.json',
  'test-fixtures/', 'pnpm-lock.yaml', '.github/workflows/ci.yml',
];

function rejects(from: string, to: string) {
  expect(job).toContain(from);
  const changed = ci.replace(job, () => job.replace(from, to));
  expect(checkWorkflow('ci.yml', changed).map(f => f.rule)).toContain('mutation-job');
}

describe('mutation scope', () => {
  it('checks out unconditionally and guards every step after scope, including the main-only cache save', () => {
    const steps = job.split('      - name: ').slice(1);
    expect(steps[0]).toMatch(/^Check out\n/);
    expect(steps[0]).not.toContain('if:');
    expect(steps[1]).toMatch(/^Check mutation inputs\n/);
    expect(steps[1]).toContain("if: github.event_name == 'pull_request'");
    for (const step of steps.slice(2)) expect(step).toContain(condition);
    expect(checkWorkflow('ci.yml', ci)).toEqual([]);
  });

  it.each(inputs)('rejects the omission of %s from the diff', path => {
    const scope = job.split('      - name: ')[2]!;
    expect(scope).toContain(' ' + path);
    rejects(scope, scope.replace(' ' + path, ''));
  });

  it.each([
    ['default skip', 'run=true', 'run=false'],
    ['fetch failure ignored', 'origin "$BASE_SHA" &&', 'origin "$BASE_SHA" || true &&'],
    ['rename hides a deleted path', '--no-renames', '--find-renames'],
    ['wrong base', 'github.event.pull_request.base.sha', 'github.sha'],
    ['wrong scope event', "if: github.event_name == 'pull_request'", "if: github.event_name == 'push'"],
    ['scope on every event', "if: github.event_name == 'pull_request'", 'if: true'],
    ['scope always skips', 'run=$run', 'run=false'],
    ['extra input', ' packages/testkit/', ' packages/testkit/ apps/web/'],
    ['missing guard', 'if: ' + condition, 'if: true'],
    ['skip outside PRs', condition, "steps.scope.outputs.run == 'true'"],
    ['cache save on a PR', "github.ref == 'refs/heads/main' &&", ''],
  ])('rejects %s', (_why, from, to) => rejects(from, to));

  it.each(['push', 'schedule', 'workflow_dispatch'])('rejects skipping the mutation command on %s', event => {
    const step = 'Mutation testing (safety, whole-score 90% gate)\n        if: ';
    rejects(step + condition, step + `github.event_name != '${event}'`);
  });
});
