import type { Job } from '../jobModel.ts';
import type { JobSnapshot, ZeroPoint } from '../jobUi.ts';
import type { ToolEntry } from '../library.ts';
import type { RunZeroCheck } from '../zeroPlan.ts';

interface StartInputs {
  readonly file: string | null;
  readonly job: Job | null;
  readonly board: ZeroPoint | null;
  readonly tools: readonly ToolEntry[];
  readonly report: JobSnapshot['report'];
  readonly zero?: RunZeroCheck;
  readonly tick?: readonly string[];
}

/** Use the file and the facts being confirmed, independent of UI navigation and job labels. */
export function startFingerprint({ file, job, board, tools, report, zero, tick }: StartInputs): string {
  return JSON.stringify([file, job?.file, job?.machine, job?.placement, job?.setup, board, tools, report, zero, tick]);
}
