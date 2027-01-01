import type { CutZero } from '../cutZero.ts';
import type { Job } from '../jobModel.ts';
import type { JobSnapshot, ZeroPoint } from '../jobUi.ts';
import type { ToolEntry } from '../library.ts';
import type { RunZeroCheck } from '../zeroPlan.ts';

interface StartInputs {
  readonly profile?: import('@synthetos/library').MachineProfile | null | undefined;
  readonly file: string | null;
  readonly job: Job | null;
  readonly board: ZeroPoint | null;
  /** The zero of each system the file cuts in (cutZero.ts). */
  readonly each?: CutZero['each'];
  readonly tools: readonly ToolEntry[];
  readonly report: JobSnapshot['report'];
  readonly zero?: RunZeroCheck;
  readonly tick?: readonly string[];
}

/** Use the file and the facts being confirmed, independent of UI navigation and job labels. */
export function startFingerprint({ profile, file, job, board, each, tools, report, zero, tick }: StartInputs): string {
  return JSON.stringify([file, profile, job?.file, job?.machine, job?.placement, job?.setup, board, each,tools, report, zero, tick]);
}
