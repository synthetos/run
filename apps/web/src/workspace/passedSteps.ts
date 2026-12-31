/**
 * Which of Stock and Zero the person has passed (Next, or a value changed there) for the open job and its file, so a
 * default nobody looked at is never shown as done. In memory only: after a reload, and with another file, both are to
 * do again. Kept outside the Job, because a new Job object drops the zero set on the board for it (zeroAdoption.ts).
 */
import { signal } from '@preact/signals';
import { activeJob, type Job } from './jobModel.ts';
import { jobStep, type JobStep } from './jobWorkflow.ts';

type PassedStep = 'stock' | 'zero';

const passed = signal<{ readonly key: string; readonly steps: readonly PassedStep[] } | null>(null);

function keyOf(job: Job): string {
  return `${job.id}/${job.file?.hash ?? ''}`;
}

export function stepPassed(job: Job, step: PassedStep): boolean {
  return passed.value?.key === keyOf(job) && passed.value.steps.includes(step);
}

export function passStep(job: Job | null, step: PassedStep): void {
  if (job === null) return;
  const key = keyOf(job);
  const before = passed.peek();
  const steps = before?.key === key ? before.steps : [];
  if (!steps.includes(step)) passed.value = { key, steps: [...steps, step] };
}

/** The footer's Next: it passes the step it leaves. The step bar only moves. */
export function nextStep(from: JobStep, to: JobStep): void {
  if (from === 'stock' || from === 'zero') passStep(activeJob.peek(), from);
  jobStep.value = to;
}
