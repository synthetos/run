/**
 * Set zero takes a G92 off the board before it writes the zero (SAFETY H68). TinyG works out `G10 L20` with the G92 in
 * force, and the next M30 or reset takes the G92 away: a zero written under it would then move by it.
 *
 * Not at a tool change or a program stop: there the file's own G92 counts (toolZero.ts).
 *
 * Pure.
 */
import { reportedOffsets } from '@synthetos/schema';
import type { ChangeKind, ReadValue, SessionState } from '../types.ts';

/** True unless the board was read, since the last job, to have no G92. */
export function clearsFirst(s: Pick<SessionState, 'base' | 'values' | 'offsetsDue'>, change: ChangeKind): boolean {
  if (change !== 'setZero' || s.base === 'PROGRAM_PAUSED') return false;
  const read = s.values['g92'];
  const old = s.offsetsDue !== undefined && read !== undefined && read.at < s.offsetsDue;
  return old || temporary(read) !== false;
}

/** Whether a G92 is in force in this read; undefined when it does not say. */
export function temporary(read: ReadValue | undefined): boolean | undefined {
  return read?.status === 0 ? reportedOffsets(read.value)?.active : undefined;
}
