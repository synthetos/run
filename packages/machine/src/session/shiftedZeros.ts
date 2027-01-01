/**
 * Which zeros were set while a G92 stood on their axis, kept in the record of the board (zeroUnderG92.ts says what
 * for). Apart from that rule, because the firmware page keeps the record too and holds no job control. Pure.
 */
import type { Shifted, ZeroAxis } from './liveState.ts';
import { mapped, ZERO_AXES } from './openZeros.ts';
import type { SessionState } from './types.ts';

/** A G92 stands on this axis by the last read; true as well when it was not read since the last job. */
function shiftOn(s: SessionState, axis: ZeroAxis): boolean {
  const read = s.values['g92'];
  if (read?.status !== 0 || read.at < (s.offsetsDue ?? 0)) return true;
  return (read.value as Readonly<Record<string, unknown>> | null)?.[axis] !== 0;
}

/** Of these axes, those with a G92. */
export function underG92(s: SessionState, axes: readonly string[]): readonly string[] {
  return ZERO_AXES.filter((axis) => axes.includes(axis) && shiftOn(s, axis));
}

/** These zeros of `system` were set now, those of `under` with a G92 on them. */
export function shiftedWith(shifted: Shifted, { system, axes }: { readonly system: number; readonly axes: readonly string[] }, under: readonly string[]): Shifted {
  const kept = mapped<true>(shifted ?? {}, (was, axis, of) => {
    if (of !== system || !axes.includes(axis)) return was;
    return under.includes(axis) ? true : undefined;
  });
  return Object.keys(kept).length > 0 ? kept : undefined;
}
