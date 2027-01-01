/**
 * The board's part of the Z zero at a tool change: how TinyG names, writes and reports the offset of one coordinate
 * system. Which system it is, and when there is none, is the G-code rule in toolZero.ts, the same for every board.
 *
 * TinyG works out `G10 L20 P<n>` from the machine position, G92 and the tool offset, so it is right for a system that
 * is not active. It reports a position in the active system only, and offsets in the units it works in at the time.
 */
import type { AxisGroup } from './toolZeroTypes.ts';
import type { Axis, SessionState } from './types.ts';

/** The read that holds the offsets of `system` (1..6): `g54`..`g59`. */
export const offsetToken = (system: number): string => `g${53 + system}`;

/** The system a Set zero line (`G10 L20 P<n> ...`) names. */
export function zeroedSystem(line: string): number {
  return Number(/P(\d)/.exec(line)?.[1]);
}

/** The offsets of `system` read after `since` (the stop), so in the units of the reported position; null when not. */
export function offsetsSince(s: SessionState, system: number, since: number): AxisGroup | null {
  const read = s.values[offsetToken(system)];
  if (read === undefined || read.status !== 0 || read.at <= since) return null;
  return read.value as AxisGroup;
}

/** The reported position plus the active offset is the position without either; less the other offset, it is that system's. */
export function positionIn(pos: AxisGroup, active: AxisGroup, other: AxisGroup): AxisGroup {
  const out: Partial<Record<Axis, number>> = {};
  for (const axis of Object.keys(pos) as Axis[]) {
    const at = Number(pos[axis]) + Number(active[axis]) - Number(other[axis]);
    if (Number.isFinite(at)) out[axis] = Math.round(at * 1e4) / 1e4;
  }
  return out;
}
