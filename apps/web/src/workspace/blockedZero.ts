/**
 * A file stopped by a cut past travel that starts from its own work zero: that zero is not done, whoever set it, and
 * only another one (or another file) lets the job start. Words and ways only: the session decides what is blocked.
 */
import type { PreviewResult } from '../gcode-worker/pipeline.ts';
import { lineText } from '../gcode-worker/lines.ts';
import type { JobSnapshot } from './jobUi.ts';
import { systemAtLine } from './run/lineSystem.ts';

export interface BlockedZero {
  /** The system the blocked line cuts in; null while the file names none up to there. */
  readonly system: string | null;
}

type File = Pick<PreviewResult, 'hash' | 'bytes' | 'spans'>;

const WORK_AXIS = /^line \d+: [XYZ] would /;
/** Machine coordinates and the stored positions: no work zero is in them. */
const OWN_PLACE = /G0*(?:28|30|53)(?![\d.])/i;

export function blockedZero(job: Pick<JobSnapshot, 'hash' | 'report'> | null | undefined, file: File | null | undefined): BlockedZero | null {
  if (job == null || file == null || job.hash !== file.hash) return null;
  const block = job.report?.travel?.block;
  if (block == null || block.line === null || !WORK_AXIS.test(block.text)) return null;
  if (OWN_PLACE.test(lineText(file.bytes, file.spans, block.line - 1))) return null;
  return { system: systemAtLine(file, block.line) };
}
