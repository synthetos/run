import { MUTATION_JOB } from './mutationJob.ts';
import type { AddFinding, Flag } from './policyTypes.ts';
import { jobBlock, jobScalar, listValue, readLines, type Job, type Line } from './workflowSyntax.ts';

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

/** The only `write` permission scopes any job may hold, by workflow file and job. */
export const WRITE_PERMISSIONS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  'ci.yml': { attest: ['id-token', 'attestations'] },
};

export function checkJobKeys(lines: readonly Line[], add: AddFinding): void {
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
}

function checkTopPermissions(lines: readonly Line[], add: AddFinding): void {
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
}

export function checkPermissions(name: string, lines: readonly Line[], jobs: readonly Job[], add: AddFinding): void {
  checkTopPermissions(lines, add);
  const allowedWrites = WRITE_PERMISSIONS[name] ?? {};
  for (const job of jobs) {
    for (const line of jobBlock(job, 'permissions')) {
      const m = /^([a-z-]+):\s*write\b/.exec(line.text);
      if (m?.[1] !== undefined && !(allowedWrites[job.name] ?? []).includes(m[1])) {
        add(line.no, 'write-permission', `job '${job.name}' may not hold ${m[1]}: write`);
      }
    }
  }
}

export function checkTestJobs(lines: readonly Line[], jobs: readonly Job[], add: AddFinding): void {
  const onIndex = lines.findIndex((l) => !l.inBlock && l.indent === 0 && /^(on|"on"|'on'):/.test(l.text));
  const triggers = onIndex === -1 ? [] : lines.slice(onIndex + 1).filter((l, i, all) => all.slice(0, i + 1).every((x) => x.indent > 0 || x.text === '')).map((l) => l.text);
  if (!triggers.some((t) => /^pull_request:/.test(t))) add(onIndex + 1, 'verify-job', 'ci.yml must run on pull_request');
  checkMutationJob(jobs, triggers, add);
  checkVerify(jobs, add);
  const e2e = jobs.find((j) => j.name === 'e2e');
  if (e2e !== undefined) checkE2E(e2e, add);
  const fake = jobs.find((j) => j.name === 'e2e-fake-serial');
  if (fake !== undefined) checkFakeSerial(fake, add);
}

function checkVerify(jobs: readonly Job[], add: AddFinding): void {
  const verify = jobs.find((j) => j.name === 'verify');
  if (verify === undefined) {
    add(1, 'verify-job', 'ci.yml must have a verify job');
  } else {
    if (jobScalar(verify, 'if') !== undefined) add(verify.line, 'verify-job', 'the verify job must not be conditional');
    if (!verify.lines.some((l) => /^(?:-\s+)?run:\s*pnpm (?:-r )?test\b/.test(l.text))) {
      add(verify.line, 'verify-job', 'the verify job must run the unit tests (pnpm -r test)');
    }
  }
}

function checkE2E(e2e: Job, add: AddFinding): void {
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
  checkStepOrder(e2e, E2E_STEPS, (line, message) => add(line, 'e2e-job', message));
}

function checkFakeSerial(fake: Job, add: AddFinding): void {
  const flag = (line: number, message: string): void => add(line, 'fake-serial-job', message);
  if (jobScalar(fake, 'if') !== undefined) flag(fake.line, 'the e2e-fake-serial job must not be conditional');
  if (!listValue(fake, 'needs').includes('build')) flag(fake.line, 'the e2e-fake-serial job must need build (it compares against the uploaded artifact)');
  for (const l of fake.lines) {
    if (Object.keys(E2E_ENV).some((key) => l.text.includes(key))) flag(l.no, 'the e2e-fake-serial job may not name RUN_E2E_SITE or RUN_E2E_WORKER');
    if (/uses:\s*actions\/upload-artifact@/.test(l.text)) flag(l.no, 'the e2e-fake-serial job may not upload anything: the test build is never an artifact');
  }
  checkStepOrder(fake, FAKE_SERIAL_STEPS, flag);
  const build = fake.lines.find((l) => l.text.replace(/^-\s+/, '') === FAKE_SERIAL_STEPS[0]);
  const download = fake.lines.find((l) => /uses:\s*actions\/download-artifact@/.test(l.text));
  if (build !== undefined && download !== undefined && download.no < build.no) {
    flag(download.no, 'the e2e-fake-serial job must build the test artifact before it downloads anything into the checkout');
  }
}

function checkStepOrder(job: Job, steps: readonly string[], flag: Flag): void {
  let previous = 0;
  for (const step of steps) {
    const found = job.lines.find((l) => l.no > previous && l.text.replace(/^-\s+/, '') === step);
    if (found === undefined) {
      flag(job.line, `the ${job.name} job must run '${step}' after the steps before it`);
    } else {
      previous = found.no;
    }
  }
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
