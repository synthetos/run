/**
 * The G92 that stood on an axis when its zero was set, kept with that zero (zeroUnderG92.ts says what for). Apart from
 * that rule, because the firmware page keeps the board's record too and holds no job control. Pure.
 */
import type { ByZero, ZeroAxis } from './liveState.ts';
import { mapped, ZERO_AXES } from './openZeros.ts';
import type { SessionState } from './types.ts';

const INCH = 25.4;

type Shift = Partial<Record<ZeroAxis, number | null>>;

/** mm in the unit that the board printed the G92 in; null when that is not known. */
function unitMm(s: SessionState): number | null {
  const unit = s.job?.phase === 'toolChange' ? s.job.toolChange?.units : s.values['unit']?.value;
  return unit === 1 ? 1 : unit === 0 ? INCH : null;
}

/** The G92 on this axis as last read, mm. Null: not read since the last job, or it cannot be told. */
export function g92On(s: SessionState, axis: ZeroAxis): number | null {
  const read = s.values['g92'];
  if (read?.status !== 0 || read.at < (s.offsetsDue ?? 0)) return null;
  const value = (read.value as Readonly<Record<string, unknown>> | null)?.[axis];
  if (value === 0) return 0;
  const mm = unitMm(s);
  return typeof value === 'number' && mm !== null ? value * mm : null;
}

/** What is kept with a zero that was just read back: the G92 on each of its axes that has one. */
export function underG92(s: SessionState, axes: readonly string[]): Shift {
  return Object.fromEntries(ZERO_AXES.filter((axis) => axes.includes(axis)).map((axis) => [axis, g92On(s, axis)] as const).filter(([, shift]) => shift !== 0));
}

/** These zeros of `system` were set now, and no other G92 counts for them any more. */
export function shiftedWith(shifted: ByZero<number | null>, system: number, axes: readonly string[], now: Shift): ByZero<number | null> {
  return mapped(shifted, (was, axis, of) => (of === system && axes.includes(axis) ? now[axis] : was));
}
