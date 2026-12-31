/**
 * Whether the person has passed Stock (Next, or a value changed there) for the open job and its file, so a default
 * nobody looked at is never shown as done. In memory only: after a reload, and with another file, it is to do again.
 * Kept outside the Job, because a new Job object drops the zero set on the board for it (zeroAdoption.ts). Zero is not
 * kept here: the board says whether it is done (boardZeroCheck.ts).
 */
import { signal } from '@preact/signals';
import { activeJob, type Job } from './jobModel.ts';
import { jobStep, type JobStep } from './jobWorkflow.ts';

const passed = signal<string | null>(null);

function keyOf(job: Job): string {
  return `${job.id}/${job.file?.hash ?? ''}`;
}

export function stockPassed(job: Job): boolean {
  return passed.value === keyOf(job);
}

export function passStock(job: Job | null): void {
  if (job !== null) passed.value = keyOf(job);
}

/** The footer's Next: leaving Stock passes it. The step bar only moves. */
export function nextStep(from: JobStep, to: JobStep): void {
  if (from === 'stock') passStock(activeJob.peek());
  jobStep.value = to;
}
