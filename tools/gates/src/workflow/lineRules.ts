import { backupStep } from './backupCredentials.ts';
import { dataProvisionOrPreflight, dataStep, DATA_MIGRATION } from './dataCredentials.ts';
import { DEPLOY_ENVIRONMENTS, DEPLOY_JOBS, DEPLOY_SECRET } from './deployRules.ts';
import type { AddFinding } from './policyTypes.ts';
import { confinedSecret, D1_SECRET, d1ReadinessIsConfined, d1StepIsConfined } from './releasesKeyCredential.ts';
import { stepOf, type Job, type Line } from './workflowSyntax.ts';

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

const SHA_PIN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_./-]+)?@[0-9a-f]{40}$/;

function checkSyntax(line: Line, raw: string, add: AddFinding): void {
  const content = line.text;
  if (/\t/.test(raw)) add(line.no, 'yaml-subset', 'tab character; indent with spaces');
  if (!line.inBlock) {
    if (/(^|[\s[{,:])&[A-Za-z_]/.test(content) || /(^|[\s[{,:])\*[A-Za-z_]/.test(content) || /(^|\s)<<\s*:/.test(content)) {
      add(line.no, 'yaml-subset', 'YAML anchors, aliases and merge keys are not allowed');
    }
  }
}

function checkDeploySecrets(job: Job, line: Line, add: AddFinding): void {
  const step = stepOf(job, line);
  const env = DEPLOY_ENVIRONMENTS[job.name] ?? '';
  const admitsD1 = (): boolean =>
    backupStep(step, job.name) || dataProvisionOrPreflight(step, job.name) ||
    dataStep(step, job.name, DATA_MIGRATION) || d1StepIsConfined(step, env) || d1ReadinessIsConfined(step, env);
  for (const m of line.text.matchAll(/\bsecrets\b(\s*\.\s*([A-Za-z0-9_]+))?/g)) {
    if (m[2] !== DEPLOY_SECRET && !confinedSecret(m[2], step, env, admitsD1)) {
      add(line.no, 'secret-outside-deploy', `deploy jobs may use secrets.${DEPLOY_SECRET}; the D1 credential is confined to the reviewed migration step`);
    }
  }
}

function checkCredentials(line: Line, deploy: Job | undefined, add: AddFinding): void {
  const content = line.text;
  // Secrets: only in the deploy jobs, and only the deploy token or the confined D1 migration token.
  if (/\bsecrets\b/.test(content) || (content.includes(DEPLOY_SECRET) || content.includes(D1_SECRET))) {
    if (deploy === undefined) {
      add(line.no, 'secret-outside-deploy', `only ${DEPLOY_JOBS.join(' and ')} may reference secrets or ${DEPLOY_SECRET}`);
    } else {
      checkDeploySecrets(deploy, line, add);
    }
  }
  if (deploy !== undefined && /\bwrangler\s+d1\b/.test(content) && !d1StepIsConfined(stepOf(deploy, line), DEPLOY_ENVIRONMENTS[deploy.name] ?? '') && !dataStep(stepOf(deploy, line), deploy.name, DATA_MIGRATION)) {
    add(line.no, 'd1-credentials', 'D1 migrations must use only the separate D1 token in the pinned migration step');
  }
  if (/\bsecrets\s*:\s*inherit\b/.test(content) || /secrets\s*\[/.test(content) || /toJSON\(\s*secrets/.test(content)) {
    add(line.no, 'secret-outside-deploy', 'secrets: inherit, secrets[...] and toJSON(secrets) are not allowed');
  }
}

function checkActions(line: Line, add: AddFinding): void {
  const content = line.text;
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
}

function checkReferences(line: Line, add: AddFinding): void {
  const content = line.text;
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

export function checkLines(name: string, source: string, workflow: { lines: readonly Line[]; jobs: readonly Job[] }, add: AddFinding): void {
  const { lines, jobs } = workflow;
  const raw = source.split('\n');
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
    if (name === 'ci.yml' && job === undefined && !line.inBlock && line.indent === 0 && /^(?:env|defaults):/.test(line.text)) {
      add(line.no, 'mutation-job', 'workflow-level env/defaults could override the reviewed mutation job');
    }
    checkSyntax(line, raw[line.no - 1] ?? '', add);
    checkCredentials(line, isDeploy ? job : undefined, add);
    checkActions(line, add);
    checkReferences(line, add);
  }
}
