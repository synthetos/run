import { TRAVEL_AXES, type TravelAxis } from './travel.ts';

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
