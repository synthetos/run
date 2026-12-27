import { backupStep, backupProvision, BACKUP_DEPLOY } from './backupCredentials.ts';
import { dataOrder, dataStep, DATA_MIGRATION, DATA_DEPLOY } from './dataCredentials.ts';
import { d1ReadinessIsConfined, d1StepIsConfined } from './releasesKeyCredential.ts';
import { jobBlock, jobScalar, listValue, parseConjunction, stepOf, type Job, type Line } from './workflowSyntax.ts';
import type { AddFinding, Flag } from './policyTypes.ts';

export const DEPLOY_JOBS: readonly string[] = ['deploy-staging', 'deploy-production'];
export const DEPLOY_ENVIRONMENTS: Readonly<Record<string, string>> = {
  'deploy-staging': 'staging',
  'deploy-production': 'production',
};
export const DEPLOY_NEEDS: readonly string[] = ['verify', 'mutation', 'build', 'e2e', 'e2e-fake-serial', 'attest'];

export const DEPLOY_SECRET = 'CLOUDFLARE_API_TOKEN';

export function checkEnvironments(name: string, jobs: readonly Job[], add: AddFinding): void {
  // Environments and the deploy gate.
  for (const job of jobs) {
    const env = jobScalar(job, 'environment');
    const envName = env === undefined ? undefined : env.value !== '' ? env.value : /^name:\s*(\S+)$/.exec(jobBlock(job, 'environment').find((l) => /^name:/.test(l.text))?.text ?? '')?.[1];
    if (name !== 'ci.yml' || !DEPLOY_JOBS.includes(job.name)) {
      if (env !== undefined) add(env.line, 'environment-outside-deploy', `job '${job.name}' may not use an environment`);
      continue;
    }
    checkDeployGate(job, envName, env?.line, add);
  }
}

function checkDeployGate(job: Job, envName: string | undefined, envLine: number | undefined, add: AddFinding): void {
  const gate = jobScalar(job, 'if');
  const terms = parseConjunction(gate?.value ?? '');
  if (
    terms === undefined ||
    !terms.some((t) => t.path === 'github.event_name' && t.value === 'push') ||
    !terms.some((t) => t.path === 'github.ref' && t.value === 'refs/heads/main')
  ) {
    add(gate?.line ?? job.line, 'deploy-gate', `job '${job.name}' must run only when github.event_name == 'push' && github.ref == 'refs/heads/main'`);
  }
  const needs = listValue(job, 'needs');
  const missing = DEPLOY_NEEDS.filter((n) => !needs.includes(n));
  if (missing.length > 0) add(job.line, 'deploy-gate', `job '${job.name}' must need ${missing.join(', ')}`);
  if (envName !== DEPLOY_ENVIRONMENTS[job.name]) {
    add(envLine ?? job.line, 'deploy-gate', `job '${job.name}' must use the protected environment '${DEPLOY_ENVIRONMENTS[job.name] ?? ''}'`);
  }
}

/** The exact condition of the undo step: the same in both environments since OD-40 (one string, so they cannot drift). */
const UNDO_IF = "if: failure() && steps.deploy.outcome == 'success' && steps.site_smoke.outcome == 'failure'";
export const ROLLBACK_IF = { staging: UNDO_IF, production: UNDO_IF } as const;

/** ci.yml: a deploy whose later steps fail is undone (`deploy-rollback`). */
export function checkRollback(jobs: readonly Job[], add: AddFinding): void {
  for (const name of DEPLOY_JOBS) {
    const job = jobs.find((j) => j.name === name);
    if (job === undefined) continue;
    const env = DEPLOY_ENVIRONMENTS[name] ?? '';
    const flag = (line: number, message: string): void => add(line, 'deploy-rollback', message);
    const text = (l: Line): string => l.text.replace(/^-\s+/, '');
    const deployId = job.lines.find((l) => !l.inBlock && text(l) === 'id: deploy');
    const wrangler = job.lines.find((l) => /wrangler deploy /.test(l.text) && !dataStep(stepOf(job,l),name,DATA_DEPLOY));
    const smoke = job.lines.find((l) => text(l) === `run: node tools/gates/src/smoke/cli.ts --env ${env}`);
    const undo = job.lines.find((l) => text(l) === `run: node tools/gates/src/deploy/rollback-cli.ts ${env} ci/deploy-toolchain/node_modules/.bin/wrangler`);
    if (deployId === undefined || wrangler === undefined || wrangler.no < deployId.no) {
      flag(job.line, `job '${name}': the step that runs wrangler deploy must have 'id: deploy'`);
    }
    if (undo === undefined) {
      flag(job.line, `job '${name}' must run rollback-cli.ts ${env} when a step after the deploy fails`);
      continue;
    }
    if (smoke !== undefined && !stepOf(job, smoke).some(l => l.text === 'id: site_smoke')) flag(smoke.no, 'post-deploy smoke must have id: site_smoke');
    if (smoke === undefined || undo.no < smoke.no) flag(undo.no, `job '${name}': the undo step must come after the smoke test`);
    // The step's `if:` is the nearest step-level `if:` above its run line within the same step.
    const stepStart = [...job.lines].reverse().find((l) => !l.inBlock && l.no < undo.no && /^-\s+name:/.test(l.text));
    const cond = job.lines.find((l) => !l.inBlock && l.no > (stepStart?.no ?? 0) && l.no < undo.no && /^if:/.test(text(l)));
    const required = env === 'production' ? ROLLBACK_IF.production : ROLLBACK_IF.staging;
    if (cond === undefined || text(cond) !== required) flag(undo.no, `job '${name}': the undo step must run under exactly ${required}`);
  }
}

/** The deployment configuration the preflight writes and wrangler is given (`deploy-config`). */
export const DEPLOY_CONFIG = 'workers/run/wrangler.deploy.json';

/** The exact preflight line of a deploy job. */
export function preflightLine(env: string): string {
  return `run: node tools/gates/src/deploy/preflight.ts workers/run/wrangler.jsonc ${env} --write ${DEPLOY_CONFIG}`;
}

/**
 * ci.yml: each deploy job writes the allowlisted deployment configuration in
 * its preflight and every wrangler invocation uses only that file
 * (`deploy-config`, P0-04 review). wrangler runs a configured custom build
 * even under --no-bundle, in this job, with the deploy token.
 */
export function checkDeployConfig(jobs: readonly Job[], add: AddFinding): void {
  for (const name of DEPLOY_JOBS) {
    const job = jobs.find((j) => j.name === name);
    if (job === undefined) continue;
    const env = DEPLOY_ENVIRONMENTS[name] ?? '';
    const flag = (line: number, message: string): void => add(line, 'deploy-config', message);
    const preflight = checkPreflight(job, env, flag);
    checkProvisioning(job, env, flag);
    checkInvocations(job, preflight, flag);
  }
}

function checkPreflight(job: Job, env: string, flag: Flag): Line | undefined {
  const text = (l: Line): string => l.text.replace(/^-\s+/, '');
  const preflight = job.lines.find((l) => !l.inBlock && text(l) === preflightLine(env));
  if (preflight === undefined) flag(job.line, `job '${job.name}' must run exactly '${preflightLine(env)}'`);
  const configStep = preflight === undefined ? [] : stepOf(job, preflight);
  if (!d1ReadinessIsConfined(configStep, env)) flag(job.line, 'preflight must publish its configuration decision as steps.config');
  const migration = job.lines.find(l => /run: .*wrangler d1 migrations apply RUN_AUTH/.test(l.text));
  if (migration === undefined || !d1StepIsConfined(stepOf(job, migration), env)) flag(job.line, 'RUN_AUTH needs its conditional, confined migration step before deploy');
  const deployment = job.lines.find(l => /wrangler deploy /.test(l.text) && !l.text.startsWith('- name:'));
  if (migration !== undefined && deployment !== undefined && migration.no >= deployment.no) flag(migration.no, 'RUN_AUTH migration must precede deploy');
  return preflight;
}

function checkProvisioning(job: Job, env: string, flag: Flag): void {
  const name = job.name;
  for (const message of dataOrder(job.lines, name, line => stepOf(job, line))) flag(job.line, message);
  const backupSmoke = job.lines.find(l => l.text === `run: node tools/gates/src/smoke/cli.ts --env ${env}`);
  const backup = [backupProvision(env), BACKUP_DEPLOY].map(expected => job.lines.find(l => l.text === expected[expected.length - 1] && backupStep(stepOf(job, l), name, expected === BACKUP_DEPLOY)));
  if (backup.some(line => line === undefined) || backup[0]!.no <= (backupSmoke?.no ?? Infinity) || backup[1]!.no <= backup[0]!.no) flag(job.line, 'backup provisioning and attested deployment require their exact ordered steps');
}

function invocationConfig(job: Job, line: Line): string {
  const step = stepOf(job, line);
  if (backupStep(step, job.name, true)) return 'workers/backup/wrangler.deploy.json';
  if (dataStep(step, job.name, DATA_MIGRATION) || dataStep(step, job.name, DATA_DEPLOY)) return 'workers/run-data/wrangler.deploy.json';
  return DEPLOY_CONFIG;
}

function checkInvocations(job: Job, preflight: Line | undefined, flag: Flag): void {
  const name = job.name;
  // A wrangler invocation: the word wrangler followed by a subcommand. The undo step's
  // `rollback-cli.ts <env> .../wrangler` passes the binary path only (its plan uses DEPLOY_CONFIG).
  const invocations = job.lines.filter((l) => /(^|[\s/])wrangler\s+[a-z]/.test(l.text) && !/^(?:-\s+)?name:/.test(l.text));
  let deploys = 0;
  for (const l of invocations) {
    if (/\bwrangler\s+deploy\b/.test(l.text)) deploys += 1;
    // Exactly one configuration option, `--config` followed by the exact path; no --cwd (another
    // working directory) or --env-file (wrangler loads that environment, with the deploy token).
    const tokens = l.text.split(/\s+/);
    const configOptions = tokens.filter((t) => /^(?:--config|-c)(?:=|$)/.test(t));
    const at = tokens.indexOf('--config');
    if (configOptions.length !== 1 || at === -1 || tokens[at + 1] !== invocationConfig(job, l)) {
      flag(l.no, `job '${name}': every wrangler invocation must pass exactly --config ${DEPLOY_CONFIG}, and no other configuration option`);
    }
    if (tokens.some((t) => /^--(?:cwd|env-file)(?:=|$)/.test(t))) flag(l.no, `job '${name}': a wrangler invocation may not pass --cwd or --env-file`);
    if (preflight === undefined || l.no < preflight.no) flag(l.no, `job '${name}': wrangler may run only after the preflight wrote ${DEPLOY_CONFIG}`);
  }
  if (deploys === 0) flag(job.line, `job '${name}' must deploy with wrangler deploy --config ${DEPLOY_CONFIG}`);
  for (const l of job.lines) {
    if (l === preflight || invocations.includes(l)) continue;
    if (l.text.includes('wrangler.deploy.json')) flag(l.no, `job '${name}': only the preflight may write ${DEPLOY_CONFIG}`);
    if (l.text.includes('wrangler.jsonc')) flag(l.no, `job '${name}': only the preflight may read workers/run/wrangler.jsonc; wrangler gets ${DEPLOY_CONFIG}`);
  }
}

/** The step env every smoke-test step in a deploy job must declare (`smoke-credentials`). */
export const SMOKE_CREDENTIALS: Readonly<Record<string, string>> = {
  CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
  CLOUDFLARE_ACCOUNT_ID: '${{ vars.CLOUDFLARE_ACCOUNT_ID }}',
};

/**
 * ci.yml: every step of a deploy job that runs the smoke test (the staging
 * pre-deploy Access check included) passes the Cloudflare token and account
 * in its own env (`smoke-credentials`). A step's env is not inherited by the
 * next step; the positive Access check refuses without them, so a missing
 * entry would stop every staging deploy (P0 review regression). The staging
 * job must run the pre-deploy check.
 */
export function checkSmokeCredentials(jobs: readonly Job[], add: AddFinding): void {
  for (const name of DEPLOY_JOBS) {
    const job = jobs.find((j) => j.name === name);
    if (job === undefined) continue;
    const flag = (line: number, message: string): void => add(line, 'smoke-credentials', message);
    const smokeLines = job.lines.filter((l) => l.text.includes('tools/gates/src/smoke/cli.ts'));
    if (name === 'deploy-staging' && !smokeLines.some((l) => l.text.replace(/^-\s+/, '') === 'run: node tools/gates/src/smoke/cli.ts --env staging --pre-deploy')) {
      flag(job.line, "job 'deploy-staging' must run 'node tools/gates/src/smoke/cli.ts --env staging --pre-deploy' (staging must be public, with no Access application: OD-40)");
    }
    for (const smoke of smokeLines) {
      const step = stepOf(job, smoke);
      for (const [key, value] of Object.entries(name === 'deploy-production' ? { ...SMOKE_CREDENTIALS, RUN_STORAGE_ENABLED: '${{ steps.config.outputs.run_data }}' } : SMOKE_CREDENTIALS)) {
        if (!step.some((l) => !l.inBlock && l.text === `${key}: ${value}`)) {
          flag(smoke.no, `job '${name}': the smoke-test step must set ${key}: ${value} in its env (step env is not inherited)`);
        }
      }
    }
  }
}
