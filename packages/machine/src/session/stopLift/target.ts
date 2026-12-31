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

/** The target and the travel it lies in. Null: Z was not homed on its switch in this connection, or the height is not one a lift may go to. */
export function liftTarget(s: SessionState, choice: Exclude<LiftChoice, 'off'>): Pick<LiftBinding, 'target' | 'travel'> | null {
  const read = zTravel(s);
  if (read === null || !axisHomedHere(s, 'z')) return null;
  const { min, max } = read;
  // The same rounding as Go to zero's safe Z (typedLowZ.ts).
  const top = Math.round((max - BELOW_TOP_MM) * 1000) / 1000;
  const target = choice === 'automatic' ? top : choice.z;
  return Number.isFinite(target) && target >= min && target <= top ? { target, travel: { min, max } } : null;
}
