import { useRef } from 'preact/hooks';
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

type ZeroFacts = Pick<StartInputs, 'board' | 'each' | 'zero'>;

/**
 * The zero a confirmation is for. After a job it is read again: until then the last one known stands, so the same zero
 * changes nothing and another one does. What the tick itself names (`tick`) is compared as it is shown.
 */
export function useKnownZero(now: ZeroFacts, reading: boolean): ZeroFacts {
  const known = useRef(now);
  if (!reading || now.board !== null) known.current = now;
  return known.current;
}

/** Use the file and the facts being confirmed, independent of UI navigation and job labels. */
export function startFingerprint({ profile, file, job, board, each, tools, report, zero, tick }: StartInputs): string {
  return JSON.stringify([file, profile, job?.file, job?.machine, job?.placement, job?.setup, board, each,tools, report, zero, tick]);
}
