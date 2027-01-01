import { TRAVEL_AXES, type TravelAxis } from './travel.ts';

interface Xyz { readonly x: number; readonly y: number; readonly z: number }

/** The board prints 3 decimals, mm. In inches the parts are each rounded to half a thousandth of an inch. */
const SUM_MM = 0.005;
const SUM_INCH_MM = 0.03;

/**
 * The one rule for what the board's total offset (`ofs`) is worth, all in mm: it counts only while it is the sum of its
 * parts, the saved offset of the board's system and the G92. After the M30 of a job in another system, or with a G92,
 * the board prints that job's `ofs` until its next G-code line, while `coor` and `g92` are right (bench 201, 450.08,
 * 2026-12-31); only a G92 or G54..G59 still queued as the M30 was read brings it up to date. A tool length kept from a job (G43.1) is in `ofs` too, and cannot be told from an old value.
 */
export function offsetAddsUp(total: Xyz, parts: readonly Xyz[], inInches: boolean): boolean {
  const tolerance = inInches ? SUM_INCH_MM : SUM_MM;
  return (['x', 'y', 'z'] as const).every((a) => Math.abs(parts.reduce((left, part) => left - part[a], total[a])) <= tolerance);
}

/** G92.1 clears the whole group, including axes without a jog control. */
export function reportedOffsets(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const axes: Partial<Record<TravelAxis, number>> = {};
  for (const axis of TRAVEL_AXES) {
    const offset = (value as Record<string, unknown>)[axis];
    if (typeof offset === 'number' && Number.isFinite(offset)) axes[axis] = offset;
  }
  return { axes, active: Object.values(axes).some(offset => offset !== 0) };
}
