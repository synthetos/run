import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkWorkflow, readJobs, readLines } from '../src/workflow/policy.ts';
import { REPO_ROOT } from './scratch.ts';
it('manual restore is independently byte-pinned, with no scheduled restore', () => {
  const source = readFileSync(join(REPO_ROOT, '.github/workflows/database-restore.yml'), 'utf8');
  expect(checkWorkflow('database-restore.yml', source)).toEqual([]);
  for (const [before, after] of [['workflow_dispatch', 'schedule'], ['refs/heads/main', 'refs/heads/topic'], ['"environment": "production"', '"environment": "staging"'], ['node tools/backups/restore-cli.mjs', 'echo unsafe']]) expect(checkWorkflow('database-restore.yml', source.replace(before!, after!))).not.toEqual([]);
});

it('does not admit a secret-bearing scheduled backup workflow', () => {
  const restore = readFileSync(join(REPO_ROOT, '.github/workflows/database-restore.yml'), 'utf8');
  expect(checkWorkflow('database-backups.yml', restore.replace('workflow_dispatch', 'schedule'))).not.toEqual([]);
});

it('pins the staging-only restore and the second approval after verification', () => {
  const name = 'restore-staging-account.yml';
  const source = readFileSync(join(REPO_ROOT, '.github/workflows', name), 'utf8');
  expect(checkWorkflow(name, source)).toEqual([]);
  for (const part of ['workflow_dispatch', 'refs/heads/main', 'restore-staging-preview',
    'restore-staging-promote', 'needs.preview.outputs.receipt', 'inputs.promote', 'STAGING_RESTORE_TOKEN']) {
    expect(checkWorkflow(name, source.replace(part, 'changed'))).not.toEqual([]);
  }
});

it('isolates write credentials behind the staging promotion approval', () => {
  const source = readFileSync(join(REPO_ROOT, '.github/workflows/restore-staging-account.yml'), 'utf8');
  type Job = { if: string; environment?: string; needs?: string; steps: { env?: Record<string, string> }[] };
  const workflow = JSON.parse(source) as { on: Record<string, unknown>; jobs: Record<'plan' | 'preview' | 'promote', Job> };
  expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
  const { jobs, ...globalSettings } = workflow;
  expect(JSON.stringify(globalSettings)).not.toMatch(/STAGING_RESTORE_TOKEN|RUN_DATA_STAGING_DATABASE_ID/);
  const { preview, promote } = jobs;
  expect(preview.environment).toBe('restore-staging-preview');
  expect(promote.environment).toBe('restore-staging-promote');
  expect(promote.needs).toBe('preview');
  const guard = "github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch'";
  expect(promote.if).toBe(guard + " && inputs.promote && needs.preview.result == 'success' && needs.preview.outputs.receipt != ''");
  for (const [name, job] of Object.entries(workflow.jobs)) {
    if (name !== 'promote') {
      expect(job.if).toBe(guard);
      expect(JSON.stringify(job)).not.toMatch(/STAGING_RESTORE_TOKEN|RUN_DATA_STAGING_DATABASE_ID/);
    }
  }
  expect(promote.steps.at(-1)?.env).toMatchObject({
    CLOUDFLARE_API_TOKEN: '${{ secrets.STAGING_RESTORE_TOKEN }}',
    STAGING_DATABASE_ID: '${{ vars.RUN_DATA_STAGING_DATABASE_ID }}',
    APPROVED_RECEIPT: '${{ needs.preview.outputs.receipt }}',
  });
});

it('installs the pinned restore runtime in verify before backup tests', () => {
  const ci = readFileSync(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
  const verify = readJobs(readLines(ci)).find(job => job.name === 'verify-unit')!;
  const commands = verify.lines.map(line => line.text.trim());
  const install = commands.indexOf('run: pnpm --dir ci/deploy-toolchain install --frozen-lockfile --ignore-scripts');
  expect(install).toBeGreaterThan(-1);
  expect(commands.indexOf('node --test ../backups/test/*.test.mjs ../backups/local-d1.test.mjs')).toBeGreaterThan(install);
});

type RestoreJob = { steps: { env?: Record<string, string> }[] };
function checkContexts(workflow: { jobs: Record<string, RestoreJob> }) {
  const { jobs, ...global } = workflow;
  const contexts = /\b(?:secrets|vars)\b/i;
  expect(JSON.stringify(global)).not.toMatch(contexts);
  for (const [name, job] of Object.entries(jobs)) {
    const { steps, ...settings } = job;
    expect(JSON.stringify(settings)).not.toMatch(contexts);
    for (const [index, step] of steps.entries()) {
      const { env, ...rest } = step;
      expect(JSON.stringify(rest)).not.toMatch(contexts);
      const allowed = index === steps.length - 1 && ['preview', 'promote'].includes(name) ? {
        RESTORE_CATALOG: '${{ secrets.RESTORE_CATALOG }}',
        MIRROR_TOKEN: '${{ secrets.STAGING_MIRROR_READ }}',
        CLOUDFLARE_ACCOUNT_ID: '${{ vars.CLOUDFLARE_ACCOUNT_ID }}',
        ...(name === 'promote' ? {
          CLOUDFLARE_API_TOKEN: '${{ secrets.STAGING_RESTORE_TOKEN }}',
          STAGING_DATABASE_ID: '${{ vars.RUN_DATA_STAGING_DATABASE_ID }}',
        } : {}),
      } : {};
      const actual = Object.entries(env ?? {}).filter(pair => contexts.test(JSON.stringify(pair)));
      expect(Object.fromEntries(actual)).toEqual(allowed);
    }
  }
}

it('allows only specific credential references on the intended step', () => {
  const source = readFileSync(join(REPO_ROOT, '.github/workflows/restore-staging-account.yml'), 'utf8');
  checkContexts(JSON.parse(source));
  for (const extra of ['toJSON(secrets)', 'secrets.OTHER', 'vars.OTHER', "secrets['RESTORE_CATALOG']"]) {
    const changed = source.replace('secrets.STAGING_MIRROR_READ', extra);
    expect(() => checkContexts(JSON.parse(changed))).toThrow();
  }
});
