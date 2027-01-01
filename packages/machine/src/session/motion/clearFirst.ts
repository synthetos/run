/**
 * When Run takes a G92 off the board with `G92.1` (SAFETY H68): before a zero, and once a job was stopped.
 *
 * TinyG works out `G10 L20` with the G92 in force, and the next M30 or reset takes the G92 away: a zero written under it
 * would then move by it. A job that runs to its M30 leaves no G92. A stopped one would, and the next file would be cut
 * shifted by it.
 *
 * Not at a tool change or a program stop: there the file's own G92 counts (toolZero.ts). A zero set there is open once
 * that G92 goes (zeroUnderG92.ts).
 *
 * Pure.
 */
import { namesG92 } from '@synthetos/safety';
import { reportedOffsets } from '@synthetos/schema';
import type { ChangeKind, JobState, ReadValue, SessionState } from '../types.ts';

/** True unless the board was read, since the last job, to have no G92. */
export function clearsFirst(s: Pick<SessionState, 'base' | 'values' | 'offsetsDue'>, change: ChangeKind): boolean {
  if (change !== 'setZero' || s.base === 'PROGRAM_PAUSED') return false;
  const read = s.values['g92'];
  const old = s.offsetsDue !== undefined && read !== undefined && read.at < s.offsetsDue;
  return old || temporary(read) !== false;
}

/**
 * The job was just stopped, its stop is over and nothing is wrong: true when the board may have a G92, its own from
 * before the job (read at Start) or one of the file.
 */
export function clearsAfterStop({ overlays, values, job }: Pick<SessionState, 'overlays' | 'values'> & { readonly job: Pick<JobState, 'phase' | 'lines'> | null }): boolean {
  return job?.phase === 'stopped' && overlays.length === 0 && mayHaveG92(values['g92'], job);
}

/** The board may have a G92: its own, by this read, or one of the file, wherever in the file it stands. */
export function mayHaveG92(read: ReadValue | undefined, job: Pick<JobState, 'lines'>): boolean {
  return temporary(read) !== false || job.lines.some(({ body }) => namesG92(body));
}

/** Whether a G92 is in force in this read; undefined when it does not say. */
export function temporary(read: ReadValue | undefined): boolean | undefined {
  return read?.status === 0 ? reportedOffsets(read.value)?.active : undefined;
}
