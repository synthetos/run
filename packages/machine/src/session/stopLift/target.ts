/** The height a lift goes to, in machine mm, from the board's own Z travel (SAFETY §4.4a Safe Z). */
import { axisHomedHere } from '../homedAxes.ts';
import { travelLimits } from '../travelCheck.ts';
import type { SessionState } from '../types.ts';
import type { LiftBinding, LiftChoice } from './types.ts';

/** A lift stays at least this far below the top of Z travel, mm. */
const BELOW_TOP_MM = 1;

/** Both ends of Z travel as read, and how far a printed limit may be off; null when one is off or was not read. */
export function zTravel(s: SessionState): (LiftBinding['travel'] & { readonly slack: number }) | null {
  const z = travelLimits(s).Z;
  return z.kind === 'set' && z.min !== null && z.max !== null ? { min: z.min, max: z.max, slack: z.slack } : null;
}

/** The heights a lift may go to: from the bottom of Z travel to 1 mm below its top. */
export function liftRange(s: SessionState): LiftBinding['travel'] | null {
  const read = zTravel(s);
  // The same rounding as Go to zero's safe Z (typedLowZ.ts).
  return read === null ? null : { min: read.min, max: Math.round((read.max - BELOW_TOP_MM) * 1000) / 1000 };
}

/** The target and the travel it lies in. Null: Z was not homed on its switch in this connection, or the height is not one a lift may go to. */
export function liftTarget(s: SessionState, choice: Exclude<LiftChoice, 'off'>): Pick<LiftBinding, 'target' | 'travel'> | null {
  const read = zTravel(s);
  const range = liftRange(s);
  if (read === null || range === null || !axisHomedHere(s, 'z')) return null;
  const target = choice === 'automatic' ? range.max : choice.z;
  return Number.isFinite(target) && target >= range.min && target <= range.max ? { target, travel: { min: read.min, max: read.max } } : null;
}
