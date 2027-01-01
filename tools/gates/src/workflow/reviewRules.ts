import type { AddFinding, Flag } from './policyTypes.ts';
import type { Job, Line } from './workflowSyntax.ts';

/** Lines safety-review.yml must contain, in this order (each a whole line, `- ` prefix ignored). */
export const SAFETY_REVIEW_LINES: readonly string[] = [
  'ref: ${{ github.event.pull_request.base.sha }}',
  'gh api "repos/$GITHUB_REPOSITORY/pulls/$PR_NUMBER/reviews" --paginate --slurp > "$RUNNER_TEMP/reviews.json"',
  'gh api "repos/$GITHUB_REPOSITORY/collaborators/$login/permission"',
  // D40: the recorded independent review, read at the head, and the
  // comparison that binds it to the head tree.
  'record="docs/safety/reviews/pr-$PR_NUMBER.md"',
  'gh api -H "Accept: application/vnd.github.raw+json" "repos/$GITHUB_REPOSITORY/contents/$record?ref=$HEAD_SHA" > "$RUNNER_TEMP/review-record.md"',
  'gh api "repos/$GITHUB_REPOSITORY/compare/$reviewed...$HEAD_SHA" > "$RUNNER_TEMP/review-compare.json"',
  'node tools/gates/src/review/cli.ts \\',
  '--permissions "$RUNNER_TEMP/permissions.json" \\',
  '--pr "$PR_NUMBER" \\',
  '--record "$RUNNER_TEMP/review-record.md" \\',
  '--record-compare "$RUNNER_TEMP/review-compare.json"',
];

/**
 * safety-review.yml: the gate runs from the base commit and is given the
 * reviewers' actual repository permissions and the recorded independent
 * review (D40) (`safety-review-job`). This only checks the file as
 * committed: a pull request can edit this policy as well, so the primary
 * control is GitHub's native branch protection (required status checks, the
 * protected environment, and with a second maintainer required approvals and
 * Code Owner review; docs/ops/branch-protection.md).
 */
export function checkSafetyReviewJob(jobs: readonly Job[], lines: readonly Line[], add: AddFinding): void {
  const job = jobs.find((j) => j.name === 'safety-review');
  if (job === undefined) {
    add(1, 'safety-review-job', "safety-review.yml must define the 'safety-review' job");
    return;
  }
  let previous = 0;
  for (const want of SAFETY_REVIEW_LINES) {
    const found = job.lines.find((l) => l.no > previous && l.text.replace(/^-\s+/, '').includes(want) && (want.startsWith('ref:') ? l.text.replace(/^-\s+/, '') === want : true));
    if (found === undefined) add(job.line, 'safety-review-job', `the safety-review job must contain '${want}' after the lines before it`);
    else previous = found.no;
  }
  for (const l of job.lines) {
    if (!l.inBlock && /^(?:-\s+)?ref:/.test(l.text) && l.text.replace(/^-\s+/, '') !== SAFETY_REVIEW_LINES[0]) {
      add(l.no, 'safety-review-job', 'the safety-review job may check out only the base commit');
    }
  }
  checkSafetyReviewShape(job, lines, add);
}

/** The whole run block of the safety-review gate step, line for line. */
export const SAFETY_REVIEW_GATE_BLOCK: readonly string[] = [
  'node tools/gates/src/review/cli.ts \\',
  '--files "$RUNNER_TEMP/files.json" \\',
  '--reviews "$RUNNER_TEMP/reviews.json" \\',
  '--permissions "$RUNNER_TEMP/permissions.json" \\',
  '--author "$PR_AUTHOR" \\',
  '--head-sha "$HEAD_SHA" \\',
  '--pr "$PR_NUMBER" \\',
  '--record "$RUNNER_TEMP/review-record.md" \\',
  '--record-compare "$RUNNER_TEMP/review-compare.json"',
];

/** The number of steps in the safety-review job (checkout, node, three fetches, the gate). */
export const SAFETY_REVIEW_STEP_COUNT = 6;

/**
 * Keeping the required lines is not enough: `|| true` on the gate, an
 * `exit 0` before it, any other `if:` than SAFETY_REVIEW_DRAFT_IF, a custom `shell:`, a
 * step that fabricates the API answers, or NODE_OPTIONS / $GITHUB_ENV /
 * $GITHUB_PATH steering `node` would all leave them in place and pass. So
 * the gate step is the last step and its run block is exactly
 * SAFETY_REVIEW_GATE_BLOCK, the job has exactly SAFETY_REVIEW_STEP_COUNT
 * steps, and none of those escapes appears anywhere in the job (D40: with
 * zero required approvals, this rule is what a PR weakening its own
 * enforcement trips first). Still a consistency check: the fetch steps'
 * other lines are not pinned, and a PR can edit this policy too.
 */
function checkSafetyReviewShape(job: Job, lines: readonly Line[], add: AddFinding): void {
  const flag = (line: number, message: string): void => add(line, 'safety-review-job', message);
  checkDraftCondition(job, lines, flag);
  for (const l of job.lines) {
    if (!l.inBlock && /^(?:-\s+)?shell:/.test(l.text)) flag(l.no, 'the safety-review job may not set a shell: (it could neutralise the gate)');
    if (/\bNODE_OPTIONS\b|\bGITHUB_ENV\b|\bGITHUB_PATH\b/.test(l.text)) {
      flag(l.no, 'the safety-review job may not use NODE_OPTIONS, $GITHUB_ENV or $GITHUB_PATH (they can change what the gate runs)');
    }
  }
  const stepsAt = job.lines.findIndex((l) => !l.inBlock && l.indent === 4 && l.text === 'steps:');
  const steps = stepsAt === -1 ? [] : job.lines.slice(stepsAt + 1).filter((l) => !l.inBlock && l.indent === 6 && l.text.startsWith('-'));
  if (steps.length !== SAFETY_REVIEW_STEP_COUNT) {
    flag(job.line, `the safety-review job must have exactly ${SAFETY_REVIEW_STEP_COUNT} steps (found ${steps.length}); a new step changes this policy too`);
  }
  checkGateBlock(job, flag);
}

/** The one condition the job may carry (owner, 2027-01-01): a draft cannot be merged, so its review waits until it is marked ready. */
export const SAFETY_REVIEW_DRAFT_IF = 'if: github.event.pull_request.draft == false';
/** The trigger that runs the gate when a draft is marked ready. Without it the skipped check, which GitHub counts as passed, would stand. */
export const SAFETY_REVIEW_TYPES = 'types: [opened, synchronize, reopened, edited, ready_for_review]';

/** The draft condition stands at most once, on the job and never on a step, and only together with its trigger. */
function checkDraftCondition(job: Job, lines: readonly Line[], flag: Flag): void {
  const conditions = job.lines.filter((l) => !l.inBlock && /^(?:-\s+)?["']?if["']?\s*:/.test(l.text));
  conditions.forEach((l, i) => {
    if (i > 0 || l.indent !== 4 || l.text !== SAFETY_REVIEW_DRAFT_IF) {
      flag(l.no, `the safety-review job may have no if: but '${SAFETY_REVIEW_DRAFT_IF}' on the job, and its steps none (the gate must run on every pull request that is not a draft)`);
    }
  });
  const first = conditions[0];
  if (first !== undefined && !lines.some((l) => !l.inBlock && l.indent === 4 && l.text === SAFETY_REVIEW_TYPES)) {
    flag(first.no, `skipping drafts needs the trigger '${SAFETY_REVIEW_TYPES}', or the gate would not run when a draft is marked ready`);
  }
}

function checkGateBlock(job: Job, flag: Flag): void {
  const gateLine = job.lines.findIndex((l) => l.inBlock && l.blockKey === 'run' && l.text === SAFETY_REVIEW_GATE_BLOCK[0]);
  if (gateLine === -1) {
    flag(job.line, `the safety-review gate must run as a 'run: |' block starting '${SAFETY_REVIEW_GATE_BLOCK[0]}'`);
    return;
  }
  const { start, end } = blockBounds(job, gateLine);
  const block = job.lines.slice(start, end + 1);
  while (block.length > 0 && block.at(-1)?.text === '') block.pop();
  const texts = block.map((l) => l.text);
  if (texts.length !== SAFETY_REVIEW_GATE_BLOCK.length || texts.some((t, i) => t !== SAFETY_REVIEW_GATE_BLOCK[i])) {
    flag(job.lines[gateLine]?.no ?? job.line, 'the safety-review gate step must run exactly the gate command and its arguments, nothing before, after or appended');
  }
  const opener = job.lines[start - 1];
  if (opener === undefined || opener.text.replace(/^-\s+/, '') !== 'run: |') flag(opener?.no ?? job.line, "the safety-review gate must be a 'run: |' block");
  const after = job.lines.slice(end + 1).find((l) => l.text !== '');
  if (after !== undefined) flag(after.no, 'the safety-review gate must be the last step of the job');
}

function blockBounds(job: Job, gateLine: number): { start: number; end: number } {
  let start = gateLine;
  while (start > 0 && job.lines[start - 1]?.inBlock === true) start--;
  let end = gateLine;
  while (end + 1 < job.lines.length && job.lines[end + 1]?.inBlock === true) end++;
  return { start, end };
}
