/**
 * Whether the file turns the spindle on after a Resume, also once it has moved (C35: the button names the spindle
 * whenever it turns on after the press). It looks up to the next stop, where the person presses again. For the button
 * alone: whether Run starts the spindle is `restartsSpindle`, which ends at the next move.
 *
 * Pure.
 */
import { spindleStartSpeed, type SentLine } from '@synthetos/safety';
import type { JobState } from '../types.ts';

type Breaks = Pick<JobState, 'lines' | 'breakpoints'>;

/** The job stops before this line: only at the first sent line of its file line (a split move is one file line). */
export function isBreakpoint(j: Breaks, index: number): boolean {
  const line = j.lines[index] as SentLine;
  if (!j.breakpoints.includes(line.sourceLine)) return false;
  return index === 0 || (j.lines[index - 1] as SentLine).sourceLine !== line.sourceLine;
}

/** The first line from `from` on that turns the spindle on, or undefined when the file stops or ends before it. */
export function fileStartsAt(lines: readonly SentLine[], from: number): number | undefined {
  for (const [i, line] of lines.slice(from).entries()) {
    if (i > 0 && line.toolChange !== undefined) return undefined;
    if (spindleStartSpeed(line.body) !== undefined) return from + i;
    if (line.barrier) return undefined;
  }
  return undefined;
}

/** That line is reached without another press, with the breakpoints as they are now: the job would stop before its M3. */
export function spindleFollows(j: Breaks, from: number, startsAt: number | undefined): boolean {
  if (startsAt === undefined) return false;
  for (let i = from + 1; i <= startsAt && j.breakpoints.length > 0; i++) if (isBreakpoint(j, i)) return false;
  return true;
}
