import { backupStep } from './backupCredentials.ts';
import { reviewedBackupWorkflow } from './backupWorkflow.ts';
import { dataProvisionOrPreflight, dataStep, DATA_MIGRATION } from './dataCredentials.ts';
/**
 * Workflow policy check (ROADMAP P0-03, RUN_PLAN §6.2).
 *
 * Reads `.github/workflows/*.yml` as text and enforces the CI discipline that
 * keeps the deploy token away from everything but the deploy jobs:
 *
 * - `secret-outside-deploy`: no job other than `deploy-staging` and
 *   `deploy-production` mentions `secrets` (or the Cloudflare token by name),
 *   and nothing outside a job does. The deploy jobs may use only
 *   `secrets.CLOUDFLARE_API_TOKEN` (or the separate D1 token in its pinned migration step). `secrets: inherit`, `secrets[...]` and
 *   `toJSON(secrets)` are refused everywhere.
 * - `deploy-gate`: each deploy job runs only on a push to `main` (its `if:`
 *   is a plain conjunction of equalities that requires both), needs `verify`, `mutation`, `build`, `e2e`,
 *   `e2e-fake-serial` and `attest`, and declares its protected environment.
 * - `environment-outside-deploy`: no other job names an environment (an
 *   environment can carry secrets).
 * - `unpinned-action`: every `uses:` is pinned to a full commit SHA (or is a
 *   local `./` action).
 * - `banned-trigger`: no `pull_request_target` or `workflow_run`, which run
 *   with secrets on untrusted code.
 * - `expression-in-run`: no `${{ ... }}` inside a `run:` script. Values reach
 *   scripts through `env:` only, so a PR title or branch name can never
 *   become shell code.
 * - `write-permission`: no `write-all`; `write` scopes only where listed in
 *   WRITE_PERMISSIONS; top-level permissions are read-only.
 * - `continue-on-error`: refused, so a failing gate always fails the run.
 * - `mutation-job` (ci.yml): the reviewed secret-free job and cache scope,
 *   incremental/full triggers and attestation dependency cannot be bypassed.
 * - `verify-job` (ci.yml): a `verify` job with no `if:` runs the tests on
 *   every pull request.
 * - `e2e-job` (ci.yml, P0-06): the `e2e` job is unconditional, needs
 *   `build`, points RUN_E2E_SITE and RUN_E2E_WORKER at the extracted
 *   artifact for every step (and nothing else in the job names them),
 *   verifies both trees against their manifests,
 *   then runs the suite, the staging headers suite (P1-00) and the
 *   third-party canary, in that order.
 * - `fake-serial-job` (ci.yml, P0-14): the `e2e-fake-serial` job is
 *   unconditional, needs `build`, builds the fake-serial test artifact before
 *   it downloads anything, verifies the production site, runs the artifact
 *   diff against it and then the fake-serial suite, in that order. It never
 *   uploads anything (the test build must never become an artifact) and
 *   never names RUN_E2E_SITE or RUN_E2E_WORKER.
 * - `artifact-digest` (ci.yml, P0 review): the `build` job publishes the
 *   sha256 of the four artifact files as job outputs (only it can set
 *   them), and every job that downloads the artifact (`ARTIFACT_CONSUMERS`)
 *   checks the downloaded files against those outputs right after the
 *   download and before it attests, extracts or deploys anything. This
 *   closes artifact poisoning: another job of the same run replacing
 *   `run-web` under the same name.
 * - `deploy-rollback` (ci.yml, P0 review; OD-40): each deploy job's deploy step has
 *   `id: deploy`, and after the smoke test a step runs
 *   `rollback-cli.ts <env>` under exactly
 *   `if: failure() && steps.deploy.outcome == 'success' && steps.site_smoke.outcome == 'failure'`, so a deployment
 *   whose smoke test failed is rolled back to the previous version. Both environments require a
 *   successful deploy: a rollback after a failed deploy could revert the previous healthy version.
 * - `deploy-config` (ci.yml, P0-04 review): each deploy job's preflight
 *   writes the allowlisted deployment configuration (DEPLOY_CONFIG), and
 *   every wrangler invocation comes after it and uses only that file; no
 *   other line writes it or reads wrangler.jsonc. wrangler runs a configured
 *   build.command even under --no-bundle, with the deploy token.
 * - `smoke-credentials` (ci.yml, P0 review): every smoke-test step of a
 *   deploy job, the staging pre-deploy public check included, sets the
 *   Cloudflare token and account in its own env.
 * - `safety-review-job` (safety-review.yml): the gate runs from the base
 *   commit with the reviewers' repository permissions and the PR's recorded
 *   independent review bound to the head (D40). This is the rule against a
 *   PR weakening its own enforcement workflow (replacing the gate step with
 *   `run: true` fails it). A consistency check only: the primary control is
 *   native branch protection.
 * - `bundle-scan-target` (ci.yml, P1-00): every bundle scan names its
 *   target, and the target is fixed per job (BUNDLE_SCAN_TARGETS): the
 *   build job and the staging deploy scan as `staging`, the production
 *   deploy as `production` (OD-29 admits only the confined serial chunks;
 *   production motion switches remain off). Each of those jobs must scan,
 *   and no other job may.
 * - `bench-never-in-ci` (every workflow, P1-00, D41, accepted 2026-11-02): no line
 *   builds, checks, scans or serves the localhost bench build
 *   (BENCH_REFERENCES). It exists for the owner's computer only; CI proves
 *   it is never deployed through the scans (the bench marker fails every
 *   staging and production scan) and this rule.
 * - `yaml-subset`: tabs, anchors, aliases and merge keys are refused. They
 *   are valid YAML that this line-based reader could not follow, so they are
 *   not allowed to hide anything from it.
 *
 * The reader is deliberately simple: it understands the block-style YAML
 * these files use and fails closed on anything else. Dependency-free.
 */

import { checkArtifactDigests, checkBundleScanTargets } from './artifactRules.ts';
import { checkSafetyReviewJob } from './reviewRules.ts';
import { checkDeployConfig, checkEnvironments, checkRollback, checkSmokeCredentials, DEPLOY_ENVIRONMENTS, DEPLOY_JOBS, DEPLOY_NEEDS, DEPLOY_SECRET } from './deployRules.ts';
import { AUTH_PROVISION_WORKFLOW } from './authProvisionWorkflow.ts';
import { MUTATION_JOB } from './mutationJob.ts';
import { confinedSecret, D1_SECRET, d1ReadinessIsConfined, d1StepIsConfined } from './releasesKeyCredential.ts';

import { jobBlock, jobScalar, listValue, readJobs, readLines, stepOf, type Job, type Line } from './workflowSyntax.ts';
import type { AddFinding, PolicyFinding, PolicyRule } from './policyTypes.ts';

export { readJobs, readLines, parseConjunction, evaluateConjunction, type EqualityTerm, type Job } from './workflowSyntax.ts';
export type { PolicyFinding, PolicyRule } from './policyTypes.ts';

export { ARTIFACT_CONSUMERS, ARTIFACT_DIGESTS, BUNDLE_SCAN_TARGETS, DIGEST_CHECK, DIGEST_ENV } from './artifactRules.ts';
export { SAFETY_REVIEW_GATE_BLOCK, SAFETY_REVIEW_LINES, SAFETY_REVIEW_STEP_COUNT } from './reviewRules.ts';

export { DEPLOY_JOBS, DEPLOY_ENVIRONMENTS, DEPLOY_NEEDS, DEPLOY_SECRET, DEPLOY_CONFIG, ROLLBACK_IF, SMOKE_CREDENTIALS, preflightLine } from './deployRules.ts';

/** The e2e job's job-level env: the extracted artifact (tools/e2e/src/served.ts). */
export const E2E_ENV: Readonly<Record<string, string>> = {
  RUN_E2E_SITE: '${{ github.workspace }}/site',
  RUN_E2E_WORKER: '${{ github.workspace }}/worker',
};

/** The e2e job's steps that must appear, in this order (each a whole line of the job). */
export const E2E_STEPS: readonly string[] = [
  'node tools/gates/src/repro/cli.ts verify site artifact/run-web.sha256',
  'node tools/gates/src/repro/cli.ts verify worker artifact/run-worker.sha256',
  'run: pnpm --filter @synthetos/e2e e2e',
  'run: pnpm --filter @synthetos/e2e e2e:staging',
  'run: pnpm --filter @synthetos/e2e canary',
];

/** The e2e-fake-serial job's steps that must appear, in this order (each a whole line of the job). */
export const FAKE_SERIAL_STEPS: readonly string[] = [
  'run: pnpm build:fake-serial',
  'node tools/gates/src/repro/cli.ts verify site artifact/run-web.sha256',
  'run: node tools/gates/src/artifact/diff-cli.ts site apps/web/dist-fake-serial',
  'run: pnpm --filter @synthetos/e2e e2e:fake-serial',
];

/** Text that names the localhost bench build (`bench-never-in-ci`, P1-00). */
export const BENCH_REFERENCES: readonly string[] = [
  'dist-bench',
  '--mode bench',
  '--mode=bench',
  'build:bench',
  'bench:check',
  'bench:serve',
  '--target bench',
  '--target=bench',
  'bench/cli.ts',
  'artifact/bench-cli.ts',
  'e2e:bench',
  'playwright.bench',
];

/**
 * Spellings of the same thing that a substring list misses
 * (`bench-never-in-ci`): any whitespace or `=` between the flag and `bench`,
 * vite's short `-m`, and the root `pnpm check`, which builds and checks the
 * bench artifact as one of its steps.
 */
export const BENCH_REFERENCE_PATTERNS: readonly RegExp[] = [
  /(?:--mode|(?<![\w-])-m)(?:\s+|=)["']?bench(?![\w-])/,
  /--target(?:\s+|=)["']?bench(?![\w-])/,
  /\bpnpm\s+(?:run\s+)?check(?![\w:-])/,
];

/** The only `write` permission scopes any job may hold, by workflow file and job. */
export const WRITE_PERMISSIONS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  'ci.yml': { attest: ['id-token', 'attestations'] },
};

const SHA_PIN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_./-]+)?@[0-9a-f]{40}$/;

export function checkWorkflow(file: string, source: string): PolicyFinding[] {
  // Rules are chosen by the file's name, however the caller spells its path.
  const name = file.split(/[\\/]/).pop() ?? file;
  if (name === 'database-restore.yml') return reviewedBackupWorkflow(name, source) ? [] : [{ file, line: 1, rule: 'secret-outside-deploy', message: 'Backups must match the exact reviewed main-only, protected workflow' }];
  if (name === 'production-provision.yml') return source.trim() === AUTH_PROVISION_WORKFLOW.trim() ? [] : [{ file, line: 1, rule: 'secret-outside-deploy', message: 'Production provisioning must match the exact reviewed main-only, protected workflow' }];
  const findings: PolicyFinding[] = [];
  const add = (line: number, rule: PolicyRule, message: string): void => {
    findings.push({ file, line, rule, message });
  };
  const lines = readLines(source);
  const jobs = readJobs(lines);
  const jobOfLine = new Map<number, Job>();
  for (const job of jobs) {
    jobOfLine.set(job.line, job);
    for (const l of job.lines) jobOfLine.set(l.no, job);
  }

  for (const line of lines) {
    const job = jobOfLine.get(line.no);
    // Only ci.yml holds the deploy jobs: a job of the same name in any other
    // workflow is treated like every other job.
    const isDeploy = name === 'ci.yml' && job !== undefined && DEPLOY_JOBS.includes(job.name);
    const content = line.inBlock ? line.text : line.text;
    if (name === 'ci.yml' && job === undefined && !line.inBlock && line.indent === 0 && /^(?:env|defaults):/.test(line.text)) {
      add(line.no, 'mutation-job', 'workflow-level env/defaults could override the reviewed mutation job');
    }

    if (/\t/.test(source.split('\n')[line.no - 1] ?? '')) add(line.no, 'yaml-subset', 'tab character; indent with spaces');
    if (!line.inBlock) {
      if (/(^|[\s[{,:])&[A-Za-z_]/.test(content) || /(^|[\s[{,:])\*[A-Za-z_]/.test(content) || /(^|\s)<<\s*:/.test(content)) {
        add(line.no, 'yaml-subset', 'YAML anchors, aliases and merge keys are not allowed');
      }
    }

    // Secrets: only in the deploy jobs, and only the deploy token or the confined D1 migration token.
    if (/\bsecrets\b/.test(content) || (content.includes(DEPLOY_SECRET) || content.includes(D1_SECRET))) {
      if (!isDeploy) {
        add(line.no, 'secret-outside-deploy', `only ${DEPLOY_JOBS.join(' and ')} may reference secrets or ${DEPLOY_SECRET}`);
      } else {
        for (const m of content.matchAll(/\bsecrets\b(\s*\.\s*([A-Za-z0-9_]+))?/g)) {
          if (m[2] !== DEPLOY_SECRET && !confinedSecret(m[2], job === undefined ? [] : stepOf(job, line), DEPLOY_ENVIRONMENTS[job?.name ?? ''] ?? '', () => job !== undefined && (backupStep(stepOf(job, line), job.name) || dataProvisionOrPreflight(stepOf(job, line), job.name) || dataStep(stepOf(job, line), job.name, DATA_MIGRATION) || d1StepIsConfined(stepOf(job, line), DEPLOY_ENVIRONMENTS[job.name] ?? '') || d1ReadinessIsConfined(stepOf(job, line), DEPLOY_ENVIRONMENTS[job.name] ?? '')))) {
            add(line.no, 'secret-outside-deploy', `deploy jobs may use secrets.${DEPLOY_SECRET}; the D1 credential is confined to the reviewed migration step`);
          }
        }
      }
    }
    if (isDeploy && job !== undefined && /\bwrangler\s+d1\b/.test(content) && !d1StepIsConfined(stepOf(job, line), DEPLOY_ENVIRONMENTS[job.name] ?? '') && !dataStep(stepOf(job, line), job.name, DATA_MIGRATION)) {
      add(line.no, 'd1-credentials', 'D1 migrations must use only the separate D1 token in the pinned migration step');
    }
    if (/\bsecrets\s*:\s*inherit\b/.test(content) || /secrets\s*\[/.test(content) || /toJSON\(\s*secrets/.test(content)) {
      add(line.no, 'secret-outside-deploy', 'secrets: inherit, secrets[...] and toJSON(secrets) are not allowed');
    }

    if (!line.inBlock) {
      const uses = /^(?:-\s+)?uses:\s*(\S+)/.exec(content);
      if (uses?.[1] !== undefined && !uses[1].startsWith('./') && !SHA_PIN.test(uses[1])) {
        add(line.no, 'unpinned-action', `'${uses[1]}' is not pinned to a full commit SHA`);
      }
      const run = /^(?:-\s+)?run:\s*(.+)$/.exec(content);
      if (run?.[1] !== undefined && run[1].includes('${{')) {
        add(line.no, 'expression-in-run', 'pass values to run: scripts through env:, never ${{ }}');
      }
      if (/^continue-on-error:\s*(?!false\b)/.test(content.replace(/^-\s+/, ''))) {
        add(line.no, 'continue-on-error', 'continue-on-error is not allowed: a failing gate must fail the run');
      }
      if (/\bwrite-all\b/.test(content)) add(line.no, 'write-permission', 'write-all is not allowed');
    } else if (line.blockKey === 'run' && line.text.includes('${{')) {
      add(line.no, 'expression-in-run', 'pass values to run: scripts through env:, never ${{ }}');
    }

    for (const reference of BENCH_REFERENCES) {
      if (content.includes(reference)) add(line.no, 'bench-never-in-ci', `'${reference}': the localhost bench build is never built, scanned, served or deployed by CI`);
    }
    for (const pattern of BENCH_REFERENCE_PATTERNS) {
      const found = pattern.exec(content);
      if (found !== null) add(line.no, 'bench-never-in-ci', `'${found[0]}': the localhost bench build is never built, scanned, served or deployed by CI`);
    }

    if (/\b(pull_request_target|workflow_run)\b/.test(line.inBlock ? '' : content)) {
      add(line.no, 'banned-trigger', 'pull_request_target and workflow_run run privileged code on untrusted input');
    }
  }

  // Job keys: readJobs recognises only a bare `name:` at indent 2. Any other
  // line at indent 1-3 under `jobs:` (a quoted key, a flow-mapping job, odd
  // indentation) would otherwise be read as part of the previous job, which
  // could be a deploy job allowed to name the token. Fail closed instead.
  const jobsStart = lines.findIndex((l) => !l.inBlock && l.indent === 0 && l.text === 'jobs:');
  if (jobsStart !== -1) {
    for (const line of lines.slice(jobsStart + 1)) {
      if (line.inBlock || line.text === '') continue;
      if (line.indent === 0) break;
      if (line.indent < 4 && !(line.indent === 2 && /^[A-Za-z_][A-Za-z0-9_-]*:$/.test(line.text))) {
        add(line.no, 'yaml-subset', 'a job must be declared as a bare `name:` at indent 2 with a block body');
      }
    }
  }

  // Permissions: top level read-only; write scopes only where allowed.
  const top = lines.findIndex((l) => !l.inBlock && l.indent === 0 && /^permissions:/.test(l.text));
  if (top === -1) {
    add(1, 'write-permission', 'top-level permissions: must be declared (read-only)');
  } else {
    const topLine = lines[top];
    const inline = /^permissions:\s*(.*)$/.exec(topLine?.text ?? '')?.[1]?.trim() ?? '';
    const body = inline !== '' ? [inline] : lines.slice(top + 1).filter((l, i, all) => all.slice(0, i + 1).every((x) => x.indent > 0 || x.text === '')).map((l) => l.text);
    if (body.some((t) => /:\s*write\b/.test(t))) add(topLine?.no ?? 1, 'write-permission', 'top-level permissions must be read-only');
  }
  const allowedWrites = WRITE_PERMISSIONS[name] ?? {};
  for (const job of jobs) {
    for (const line of jobBlock(job, 'permissions')) {
      const m = /^([a-z-]+):\s*write\b/.exec(line.text);
      if (m?.[1] !== undefined && !(allowedWrites[job.name] ?? []).includes(m[1])) {
        add(line.no, 'write-permission', `job '${job.name}' may not hold ${m[1]}: write`);
      }
    }
  }

  checkEnvironments(name, jobs, add);

  // ci.yml: verify runs on every pull request and runs the tests.
  if (name === 'ci.yml') {
    const onIndex = lines.findIndex((l) => !l.inBlock && l.indent === 0 && /^(on|"on"|'on'):/.test(l.text));
    const triggers = onIndex === -1 ? [] : lines.slice(onIndex + 1).filter((l, i, all) => all.slice(0, i + 1).every((x) => x.indent > 0 || x.text === '')).map((l) => l.text);
    if (!triggers.some((t) => /^pull_request:/.test(t))) add(onIndex + 1, 'verify-job', 'ci.yml must run on pull_request');
    checkMutationJob(jobs, triggers, add);
    const verify = jobs.find((j) => j.name === 'verify');
    if (verify === undefined) {
      add(1, 'verify-job', 'ci.yml must have a verify job');
    } else {
      if (jobScalar(verify, 'if') !== undefined) add(verify.line, 'verify-job', 'the verify job must not be conditional');
      if (!verify.lines.some((l) => /^(?:-\s+)?run:\s*pnpm (?:-r )?test\b/.test(l.text))) {
        add(verify.line, 'verify-job', 'the verify job must run the unit tests (pnpm -r test)');
      }
    }
    const e2e = jobs.find((j) => j.name === 'e2e');
    if (e2e !== undefined) {
      if (jobScalar(e2e, 'if') !== undefined) add(e2e.line, 'e2e-job', 'the e2e job must not be conditional');
      if (!listValue(e2e, 'needs').includes('build')) add(e2e.line, 'e2e-job', 'the e2e job must need build (it tests the uploaded artifact)');
      const env = jobBlock(e2e, 'env').filter((l) => !l.inBlock);
      for (const [key, value] of Object.entries(E2E_ENV)) {
        if (!env.some((l) => l.indent === 6 && l.text === `${key}: ${value}`)) {
          add(e2e.line, 'e2e-job', `the e2e job must set ${key}: ${value} in its job-level env`);
        }
      }
      // Nothing else in the job may name them: a step-level env, an inline
      // assignment or a $GITHUB_ENV write would point a step elsewhere.
      const jobLevel = new Set(env.filter((l) => l.indent === 6).map((l) => l.no));
      for (const l of e2e.lines) {
        if (!jobLevel.has(l.no) && Object.keys(E2E_ENV).some((key) => l.text.includes(key))) {
          add(l.no, 'e2e-job', 'RUN_E2E_SITE and RUN_E2E_WORKER may be set only in the e2e job-level env');
        }
      }
      let previous = 0;
      for (const step of E2E_STEPS) {
        const found = e2e.lines.find((l) => l.no > previous && l.text.replace(/^-\s+/, '') === step);
        if (found === undefined) {
          add(e2e.line, 'e2e-job', `the e2e job must run '${step}' after the steps before it`);
        } else {
          previous = found.no;
        }
      }
    }
    const fake = jobs.find((j) => j.name === 'e2e-fake-serial');
    if (fake !== undefined) {
      const flag = (line: number, message: string): void => add(line, 'fake-serial-job', message);
      if (jobScalar(fake, 'if') !== undefined) flag(fake.line, 'the e2e-fake-serial job must not be conditional');
      if (!listValue(fake, 'needs').includes('build')) flag(fake.line, 'the e2e-fake-serial job must need build (it compares against the uploaded artifact)');
      for (const l of fake.lines) {
        if (Object.keys(E2E_ENV).some((key) => l.text.includes(key))) flag(l.no, 'the e2e-fake-serial job may not name RUN_E2E_SITE or RUN_E2E_WORKER');
        if (/uses:\s*actions\/upload-artifact@/.test(l.text)) flag(l.no, 'the e2e-fake-serial job may not upload anything: the test build is never an artifact');
      }
      let previous = 0;
      for (const step of FAKE_SERIAL_STEPS) {
        const found = fake.lines.find((l) => l.no > previous && l.text.replace(/^-\s+/, '') === step);
        if (found === undefined) {
          flag(fake.line, `the e2e-fake-serial job must run '${step}' after the steps before it`);
        } else {
          previous = found.no;
        }
      }
      const build = fake.lines.find((l) => l.text.replace(/^-\s+/, '') === FAKE_SERIAL_STEPS[0]);
      const download = fake.lines.find((l) => /uses:\s*actions\/download-artifact@/.test(l.text));
      if (build !== undefined && download !== undefined && download.no < build.no) {
        flag(download.no, 'the e2e-fake-serial job must build the test artifact before it downloads anything into the checkout');
      }
    }
    checkArtifactDigests(jobs, add);
    checkRollback(jobs, add);
    checkDeployConfig(jobs, add);
    checkSmokeCredentials(jobs, add);
    checkBundleScanTargets(jobs, add);
    for (const required of [...DEPLOY_JOBS, ...DEPLOY_NEEDS]) {
      if (!jobs.some((j) => j.name === required)) add(1, 'deploy-gate', `ci.yml must define the '${required}' job`);
    }
  }
  if (name === 'safety-review.yml') checkSafetyReviewJob(jobs, add);
  return findings;
}

/** Fail closed on the mutation gate, cache scope and full-run triggers. */
function checkMutationJob(jobs: readonly Job[], triggers: readonly string[], add: AddFinding): void {
  const flag = (line: number, message: string): void => add(line, 'mutation-job', message);
  const mutation = jobs.find(j => j.name === 'mutation');
  const shape = (lines: readonly Line[]): string => JSON.stringify(lines.filter(l => l.text !== '').map(l => [l.indent, l.inBlock, l.text]));
  if (mutation === undefined || shape(mutation.lines) !== shape(readLines(MUTATION_JOB))) {
    flag(mutation?.line ?? 1, 'mutation must use the reviewed unconditional job, commands, timeout and main-only cache save');
  }
  const expectedTriggers = ['pull_request:', 'branches: [main]', 'push:', 'branches: [main]', 'schedule:', "- cron: '0 6 * * 0'", 'workflow_dispatch:'];
  if (JSON.stringify(triggers.filter(t => t !== '')) !== JSON.stringify(expectedTriggers)) {
    flag(1, 'ci must run on main pushes and PRs targeting main, weekly Sunday 06:00 UTC and manual dispatch');
  }
  const attest = jobs.find(j => j.name === 'attest');
  if (attest === undefined || !listValue(attest, 'needs').includes('mutation')) flag(attest?.line ?? 1, 'attest must need mutation');
  for (const job of jobs) {
    if (job.name !== 'mutation' && job.lines.some(l => /@synthetos\/safety mutation|actions\/cache(?:\/|@)/.test(l.text))) {
      flag(job.line, 'mutation commands and cache actions belong only in the mutation job');
    }
  }
}
