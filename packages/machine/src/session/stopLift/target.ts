/** The height a lift goes to, in machine mm, from the board's own Z travel (SAFETY §4.4a Safe Z). */
import { homingAxis } from '@synthetos/schema';
import { axisHomedHere } from '../homedAxes.ts';
import { sessionSettings } from '../settingWrite.ts';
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

const Z_HOMING = ['zam', 'zsn', 'zsx', 'zsv'];

/** Whether the board's own settings home Z on the switch at the top of its travel; null: they were not all read. */
export function homesAtTop(s: SessionState): boolean | null {
  const settings = sessionSettings('tinyg-en', s.values);
  if (Z_HOMING.some((key) => typeof settings[key] !== 'number')) return null;
  return homingAxis(settings, 'z').end === 'max';
}

/**
 * Z was homed in this connection, on the switch at the top of its travel. That homing has shown which way is up, and
 * where the top is. A change of any Z setting since then ends it (reducers/settings.ts).
 */
export function zHomedAtTop(s: SessionState): boolean {
  return axisHomedHere(s, 'z') && homesAtTop(s) === true;
}

/** The heights a lift may go to: from the bottom of Z travel to 1 mm below its top. */
export function liftRange(s: SessionState): LiftBinding['travel'] | null {
  const read = zTravel(s);
  // Three decimals, rounded down: never closer to the top. The last term is for 4.35 - 1 = 3.3499999999999996.
  return read === null ? null : { min: read.min, max: Math.floor((read.max - BELOW_TOP_MM) * 1000 + 1e-6) / 1000 };
}

/** The target and the travel it lies in. Null: Z was not homed on its top switch in this connection, or the height is not one a lift may go to. */
export function liftTarget(s: SessionState, choice: Exclude<LiftChoice, 'off'>): Pick<LiftBinding, 'target' | 'travel' | 'slack'> | null {
  const read = zTravel(s);
  const range = liftRange(s);
  if (read === null || range === null || !zHomedAtTop(s)) return null;
  const target = choice === 'automatic' ? range.max : choice.z;
  return Number.isFinite(target) && target >= range.min && target <= range.max ? { target, travel: { min: read.min, max: read.max }, slack: read.slack } : null;
}
