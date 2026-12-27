import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checkWorkflow } from '../src/workflow/policy.ts';
import { REPO_ROOT } from './scratch.ts';

function workflow(name: string): string {
  return readFileSync(join(REPO_ROOT, '.github/workflows', name), 'utf8');
}

it('keeps line checks ahead of workflow checks, including the original path and repeated line numbers', () => {
  const file = 'nested/other.yml';
  const source = [
    'on: workflow_run',
    'permissions: { contents: write }',
    'jobs:',
    '  verify:',
    '    environment: staging',
    '    steps:',
    '      - run: echo ${{ secrets.TOKEN }}',
    '      - uses: actions/checkout@main',
  ].join('\n');
  expect(checkWorkflow(file, source)).toEqual([
    { file, line: 1, rule: 'banned-trigger', message: 'pull_request_target and workflow_run run privileged code on untrusted input' },
    { file, line: 7, rule: 'secret-outside-deploy', message: 'only deploy-staging and deploy-production may reference secrets or CLOUDFLARE_API_TOKEN' },
    { file, line: 7, rule: 'expression-in-run', message: 'pass values to run: scripts through env:, never ${{ }}' },
    { file, line: 8, rule: 'unpinned-action', message: "'actions/checkout@main' is not pinned to a full commit SHA" },
    { file, line: 2, rule: 'write-permission', message: 'top-level permissions must be read-only' },
    { file, line: 5, rule: 'environment-outside-deploy', message: "job 'verify' may not use an environment" },
  ]);
});

it('reports invalid CI jobs and artifact checks in policy order, regardless of file order', () => {
  const ci = workflow('ci.yml')
    .replace('run: pnpm -r typecheck', 'run: echo skipped')
    .replace('sha256sum --check --strict artifact-digests.txt', 'echo skipped')
    .replace('e2e:fake-serial', 'e2e:other')
    .replace('--config workers/run/wrangler.deploy.json --assets', '--config other.json --assets')
    .replace('--target production deploy-site', '--target wrong deploy-site');
  expect(checkWorkflow('nested\\ci.yml', ci).map(f => f.rule)).toEqual([
    'secret-outside-deploy', 'secret-outside-deploy',
    'verify-job', 'fake-serial-job', 'artifact-digest', 'deploy-config', 'bundle-scan-target',
  ]);
});

it('keeps safety review step count, gate body and last-step diagnostics distinct', () => {
  const review = workflow('safety-review.yml').trimEnd() + '\n          echo extra\n      - run: echo done\n';
  expect(checkWorkflow('safety-review.yml', review).map(f => f.message)).toEqual([
    'the safety-review job must have exactly 6 steps (found 7); a new step changes this policy too',
    'the safety-review gate step must run exactly the gate command and its arguments, nothing before, after or appended',
    'the safety-review gate must be the last step of the job',
  ]);
});
