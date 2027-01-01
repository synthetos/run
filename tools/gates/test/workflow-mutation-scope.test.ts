import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkWorkflow } from '../src/workflow/policy.ts';
import { REPO_ROOT } from './scratch.ts';

const ci = readFileSync(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
const job = ci.split('\n  mutation:\n')[1]!.split('\n  build:\n')[0]!;
const steps = job.split('      - name: ').slice(1);
const condition = "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch' || steps.scope.outputs.run == 'true'";
const saveIf = "if: github.ref == 'refs/heads/main' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch')";
const inputs = [
  'packages/safety/', 'packages/protocol/', 'packages/testkit/',
  'packages/safety/stryker.config.json', 'packages/safety/vitest.stryker.config.ts',
];
/** Inputs that used to start a pull request run and no longer do. */
const dropped = ['SAFETY.md', 'docs/safety/OLD-S.md', '.nvmrc', 'package.json', 'test-fixtures/', 'pnpm-lock.yaml', '.github/workflows/ci.yml'];

function rejects(from: string, to: string) {
  expect(job).toContain(from);
  const changed = ci.replace(job, () => job.replace(from, to));
  expect(checkWorkflow('ci.yml', changed).map(f => f.rule)).toContain('mutation-job');
}

/** Evaluates a step `if:` made only of `path == 'value'` terms joined by `||`. */
function runs(expression: string, context: Readonly<Record<string, string>>): boolean {
  return expression.split(' || ').some(term => {
    const m = /^([\w.]+) == '([^']*)'$/.exec(term);
    expect(m, `unsupported term: ${term}`).not.toBeNull();
    return (context[m![1]!] ?? '') === m![2];
  });
}

describe('mutation scope', () => {
  it('checks out unconditionally and guards every step after scope; only full runs save', () => {
    expect(steps[0]).toMatch(/^Check out\n/);
    expect(steps[0]).not.toContain('if:');
    expect(steps[1]).toMatch(/^Check mutation inputs\n/);
    expect(steps[1]).toContain("if: github.event_name == 'pull_request'");
    for (const step of steps.slice(2, -1)) expect(step).toContain('if: ' + condition + '\n');
    expect(steps.at(-1)).toMatch(/^Save successful full mutation results from main\n/);
    expect(steps.at(-1)).toContain(saveIf + '\n');
    expect(checkWorkflow('ci.yml', ci)).toEqual([]);
  });

  it('diffs exactly the safety, protocol and testkit inputs', () => {
    const diff = /-- \\\n([\s\S]*?)\) &&/.exec(steps[1]!)?.[1] ?? '';
    expect(diff.split(/[\s\\]+/).filter(Boolean)).toEqual(inputs);
  });

  it.each([
    ['push', {}, false],
    ['pull_request out of scope', { 'github.event_name': 'pull_request', 'steps.scope.outputs.run': 'false' }, false],
    ['pull_request in scope', { 'github.event_name': 'pull_request', 'steps.scope.outputs.run': 'true' }, true],
    ['schedule', { 'github.event_name': 'schedule' }, true],
    ['workflow_dispatch', { 'github.event_name': 'workflow_dispatch' }, true],
  ] as const)('decides whether the mutation steps run on %s', (_event, context, expected) => {
    expect(runs(condition, { 'github.event_name': 'push', ...context })).toBe(expected);
  });

  it.each(inputs)('rejects the omission of %s from the diff', path => {
    const scope = steps[1]!;
    expect(scope).toContain(' ' + path);
    rejects(scope, scope.replace(' ' + path, ''));
  });

  it.each(dropped)('rejects %s as a trigger again', path => {
    rejects(' packages/testkit/ \\', ` packages/testkit/ ${path} \\`);
  });

  it.each([
    ['default skip', 'run=true', 'run=false'],
    ['fetch failure ignored', 'origin "$GITHUB_SHA" &&', 'origin "$GITHUB_SHA" || true &&'],
    ['a commit that is no merge', 'HEAD^2 > /dev/null &&', 'HEAD^2 > /dev/null || true &&'],
    ['rename hides a deleted path', '--no-renames', '--find-renames'],
    ['the pull request as its own base', 'HEAD^1 HEAD', 'HEAD^2 HEAD'],
    ['wrong scope event', "if: github.event_name == 'pull_request'", "if: github.event_name == 'push'"],
    ['scope on every event', "if: github.event_name == 'pull_request'", 'if: true'],
    ['scope always skips', 'run=$run', 'run=false'],
    ['extra input', ' packages/testkit/', ' packages/testkit/ apps/web/'],
    ['missing guard', 'if: ' + condition, 'if: true'],
    ['skip on the nightly run', condition, "github.event_name == 'workflow_dispatch' || steps.scope.outputs.run == 'true'"],
    ['skip on manual runs', condition, "github.event_name == 'schedule' || steps.scope.outputs.run == 'true'"],
    ['work on main pushes', condition, "github.event_name != 'pull_request' || steps.scope.outputs.run == 'true'"],
    ['cache save on a PR', "github.ref == 'refs/heads/main' &&", ''],
    ['cache save on a push', "(github.event_name == 'schedule' ||", "(github.event_name == 'push' || github.event_name == 'schedule' ||"],
    ['cache save after an incremental run', saveIf, `if: github.ref == 'refs/heads/main' && (${condition})`],
  ])('rejects %s', (_why, from, to) => rejects(from, to));
});
