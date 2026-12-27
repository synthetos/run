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
 * - `verify-job` (ci.yml): static checks and all unit groups run unconditionally.
 *   The required verify aggregate accepts only success from both.
 * - `e2e-job` (ci.yml, P0-06): the `e2e` job is unconditional, needs
 *   `build`, points RUN_E2E_SITE and RUN_E2E_WORKER at the extracted
 *   artifact for every step (and nothing else in the job names them),
 *   verifies both trees against their manifests,
 *   then runs the suite, the staging headers suite (P1-00) and the
 *   third-party canary, in that order.
 * - `fake-serial-job` (ci.yml, P0-14): the `e2e-fake-serial-shard` job is
 *   unconditional, needs `build`, builds the fake-serial test artifact before
 *   it downloads anything, verifies the production site, runs the artifact
 *   diff against it and then the fake-serial suite, in that order. It never
 *   uploads anything (the test build must never become an artifact) and
 *   never names RUN_E2E_SITE or RUN_E2E_WORKER. The required aggregate
 *   accepts only success. Attestation and both deploys wait for it.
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
import { checkDeployConfig, checkEnvironments, checkRollback, checkSmokeCredentials, DEPLOY_JOBS, DEPLOY_NEEDS } from './deployRules.ts';
import { reviewedBackupWorkflow } from './backupWorkflow.ts';
import { checkLines } from './lineRules.ts';
import { AUTH_PROVISION_WORKFLOW } from './authProvisionWorkflow.ts';
import { checkJobKeys, checkPermissions, checkTestJobs } from './jobRules.ts';

import { readJobs, readLines } from './workflowSyntax.ts';
import type { PolicyFinding, PolicyRule } from './policyTypes.ts';

export { readJobs, readLines, parseConjunction, evaluateConjunction, type EqualityTerm, type Job } from './workflowSyntax.ts';
export type { PolicyFinding, PolicyRule } from './policyTypes.ts';

export { ARTIFACT_CONSUMERS, ARTIFACT_DIGESTS, BUNDLE_SCAN_TARGETS, DIGEST_CHECK, DIGEST_ENV } from './artifactRules.ts';
export { SAFETY_REVIEW_GATE_BLOCK, SAFETY_REVIEW_LINES, SAFETY_REVIEW_STEP_COUNT } from './reviewRules.ts';

export { DEPLOY_JOBS, DEPLOY_ENVIRONMENTS, DEPLOY_NEEDS, DEPLOY_SECRET, DEPLOY_CONFIG, ROLLBACK_IF, SMOKE_CREDENTIALS, preflightLine } from './deployRules.ts';

export { E2E_ENV, E2E_STEPS, WRITE_PERMISSIONS } from './jobRules.ts';
export { BENCH_REFERENCES, BENCH_REFERENCE_PATTERNS } from './lineRules.ts';

export function checkWorkflow(file: string, source: string): PolicyFinding[] {
  // Rules are chosen by the file's name, however the caller spells its path.
  const name = file.split(/[\\/]/).pop() ?? file;
  if (name === 'database-restore.yml' || name === 'restore-staging-account.yml') return reviewedBackupWorkflow(name, source) ? [] : [{ file, line: 1, rule: 'secret-outside-deploy', message: 'Backups must match the exact reviewed main-only, protected workflow' }];
  if (name === 'production-provision.yml') return source.trim() === AUTH_PROVISION_WORKFLOW.trim() ? [] : [{ file, line: 1, rule: 'secret-outside-deploy', message: 'Production provisioning must match the exact reviewed main-only, protected workflow' }];
  const findings: PolicyFinding[] = [];
  const add = (line: number, rule: PolicyRule, message: string): void => {
    findings.push({ file, line, rule, message });
  };
  const lines = readLines(source);
  const jobs = readJobs(lines);
  checkLines(name, source, { lines, jobs }, add);

  checkJobKeys(lines, add);
  checkPermissions(name, lines, jobs, add);
  checkEnvironments(name, jobs, add);

  // ci.yml: verify runs on every pull request and runs the tests.
  if (name === 'ci.yml') {
    checkTestJobs(lines, jobs, add);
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
