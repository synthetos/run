/**
 * The last check before the lift (SAFETY §4.4a Safe Z). It looks only at what the board said after the last closing
 * answer of the stop. One fact missing, old or not as expected, and Z stays where it is.
 *
 * Pure. The caller reads `LIFT_TOKENS`, counts the polls at rest and keeps the time limit.
 */
import { axisHomedHere } from '../homedAxes.ts';
import { interruptedRest } from '../motion/model.ts';
import { mm, safeZLine } from '../motionLines.ts';
import { sessionSettings } from '../settingWrite.ts';
import type { SessionState } from '../types.ts';
import { zTravel } from './target.ts';
import type { LiftBinding } from './types.ts';

const OUTPUTS = ['spe', 'spc', 'sps', 'cof', 'com'] as const;
/** What is read after the closing answers, besides the polls. */
export const LIFT_TOKENS = ['mpo', 'hom', 'home', 'z', 'unit', 'dist', ...OUTPUTS] as const;

/** Polls at rest needed after the last closing answer. */
const RESTS = 2;
/** How far Z may be from the printed position, mm: the board prints three decimals. */
const Z_UNSURE_MM = 0.01;

export type LiftCheck =
  | { readonly kind: 'lift'; readonly line: string; readonly target: number; readonly from: number }
  | { readonly kind: 'atHeight' }
  | { readonly kind: 'unavailable' };

const UNAVAILABLE: LiftCheck = Object.freeze({ kind: 'unavailable' });

/** `since`: when the last closing answer came. `rests`: complete polls at rest since then. */
export function liftCheck(s: SessionState, since: number, rests: number): LiftCheck {
  const lift = s.job?.lift;
  if (lift?.state !== 'open' || s.base !== 'STOPPING_JOB' || s.overlays.length > 0) return UNAVAILABLE;
  if (!LIFT_TOKENS.every((k) => s.values[k]?.status === 0 && s.values[k].at > since)) return UNAVAILABLE;
  if (rests < RESTS || !atRest(s) || !outputsOff(s) || !zAsBound(s, lift.bound)) return UNAVAILABLE;
  const from = freshZ(s);
  if (from === null) return UNAVAILABLE;
  // The number the board will read, not the one it was made from.
  const target = Number(mm(lift.bound.target));
  return target > from + Z_UNSURE_MM ? { kind: 'lift', line: safeZLine(target), target, from } : { kind: 'atHeight' };
}

function atRest(s: SessionState): boolean {
  return s.dwellWait == null && interruptedRest(s);
}

/** Both the read and whatever a report said since. */
function outputsOff(s: SessionState): boolean {
  return OUTPUTS.every((k) => s.values[k]?.value === 0 && s.live[k] === 0);
}

/** Z is a working linear axis, homed here, in the travel the height was checked against, and G90 holds. */
function zAsBound(s: SessionState, { travel }: LiftBinding): boolean {
  const now = zTravel(s);
  if (now === null || !axisHomedHere(s, 'z') || s.values['dist']?.value !== 0) return false;
  // Each of the two may have been printed in inches, so rounded.
  const same = (a: number, b: number): boolean => Math.abs(a - b) <= 2 * now.slack;
  return same(now.min, travel.min) && same(now.max, travel.max) && sessionSettings('tinyg-en', s.values)['zam'] === 1;
}

/** Machine Z as read. Null: no number, or a report since then says otherwise. */
function freshZ(s: SessionState): number | null {
  const value = s.values['mpo']?.value;
  const z = typeof value === 'object' ? (value as Readonly<Record<string, unknown>> | null)?.['z'] : undefined;
  return typeof z === 'number' && Math.abs(z - (s.live.mpo.z ?? NaN)) <= Z_UNSURE_MM ? z : null;
}
