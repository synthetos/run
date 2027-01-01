/**
 * The last check before the lift (SAFETY §4.4a Safe Z). It looks only at what the board said after the last closing
 * answer of the stop. One fact missing, old or not as expected, and Z stays where it is.
 *
 * Pure. The caller reads `LIFT_TOKENS`, counts the polls at rest and keeps the time limit.
 */
import { homReads } from '../homedAxes.ts';
import { inhibitedBlock } from '../inhibitedAxes.ts';
import { interruptedRest } from '../motion/model.ts';
import { mm, safeZLine } from '../motionLines.ts';
import { sessionSettings } from '../settingWrite.ts';
import type { ReadValue } from '../readTypes.ts';
import type { SessionState } from '../types.ts';
import { zHomedAtTop, zTravel } from './target.ts';
import type { LiftBinding, LiftMove, LiftRun, Position } from './types.ts';

const OUTPUTS = ['spe', 'spc', 'sps', 'cof', 'com'] as const;
/** What is read after the closing answers, besides the polls. */
export const LIFT_TOKENS = ['mpo', 'hom', 'home', 'z', 'unit', 'dist', ...OUTPUTS] as const;

/** Read again after `G90 G21`: the units, the distance mode, and the Z limits, which are printed in those units. */
export const CONFIRM_TOKENS = ['unit', 'dist', 'z'] as const;

/** Polls at rest needed after the last closing answer. */
export const RESTS = 2;
/** How far Z may be from the printed position, mm: the board prints three decimals. */
export const Z_UNSURE_MM = 0.01;

export type LiftCheck =
  | ({ readonly kind: 'lift' } & LiftMove)
  | { readonly kind: 'atHeight' }
  | { readonly kind: 'unavailable' };

const UNAVAILABLE: LiftCheck = Object.freeze({ kind: 'unavailable' });

/** `since`: when the last closing answer came. `rests`: complete polls at rest since then. */
export function liftCheck(s: SessionState, since: number, rests: number): LiftCheck {
  const lift = s.job?.lift;
  if (lift?.state !== 'open' || s.base !== 'STOPPING_JOB' || s.overlays.length > 0 || !settled(s)) return UNAVAILABLE;
  if (!LIFT_TOKENS.every((k) => s.values[k]?.status === 0 && s.values[k].at > since)) return UNAVAILABLE;
  if (rests < RESTS || !atRest(s) || !outputsOff(s) || !zAsBound(s, lift.bound)) return UNAVAILABLE;
  const from = freshZ(s);
  const speed = rapidZ(s);
  if (from === null || speed === null) return UNAVAILABLE;
  // The number the board will read, not the one it was made from.
  const target = Number(mm(lift.bound.target));
  if (target <= from + Z_UNSURE_MM) return { kind: 'atHeight' };
  return { kind: 'lift', line: safeZLine(target), target, ms: ((target - from) / speed) * 60_000, before: machineAt(s) };
}

/** The same once more, right before the move: only when the board itself says it reads millimetres and G90 now. */
export function liftNow(s: SessionState, { since, prepared }: Pick<LiftRun, 'since' | 'prepared'>, rests: number): LiftCheck {
  const said = prepared !== undefined && CONFIRM_TOKENS.every((k) => (s.values[k]?.at ?? 0) > prepared);
  return said && s.values['unit']?.value === 1 ? liftCheck(s, since, rests) : UNAVAILABLE;
}

/** Nothing waits to be written, and the board owes no answer. */
function settled(s: SessionState): boolean {
  return s.queue.length === 0 && s.expected.length === 0 && s.writing === null;
}

/** The board's own rapid speed for Z, mm/min. */
function rapidZ(s: SessionState): number | null {
  const v = sessionSettings('tinyg-en', s.values)['zvm'];
  return typeof v === 'number' && v > 0 ? v * (s.values['unit']?.value === 0 ? 25.4 : 1) : null;
}

/** Every axis of the last read of the machine position, mm. */
export function machineAt(s: SessionState): Position {
  const { value, status } = s.values['mpo'] as ReadValue;
  return status === 0 && typeof value === 'object' && value !== null ? (value as Position) : {};
}

/** At rest, with every motor where its position says: one that is not would jump with the lift (inhibitedAxes.ts). */
function atRest(s: SessionState): boolean {
  return s.dwellWait == null && interruptedRest(s) && inhibitedBlock(s, { inJob: true }) === null;
}

/** Both the read and whatever a report said since. */
function outputsOff(s: SessionState): boolean {
  return OUTPUTS.every((k) => s.values[k]?.value === 0 && s.live[k] === 0);
}

/** The two fresh reads themselves, not only what this session made of them. */
function homedAsRead(s: SessionState): boolean {
  return s.values['home']?.value === 1 && homReads(s)['z'] === 1;
}

/** Z is a working linear axis, homed here at its top, in the travel the height was checked against, and G90 holds. */
function zAsBound(s: SessionState, { travel, slack }: LiftBinding): boolean {
  const now = zTravel(s);
  if (now === null || !homedAsRead(s) || !zHomedAtTop(s) || s.values['dist']?.value !== 0) return false;
  // Each of the two may have been printed in inches, so rounded.
  const same = (a: number, b: number): boolean => Math.abs(a - b) <= slack + now.slack;
  return same(now.min, travel.min) && same(now.max, travel.max) && sessionSettings('tinyg-en', s.values)['zam'] === 1;
}

/** Machine Z as read. Null: no number, or a report since then says otherwise. */
function freshZ(s: SessionState): number | null {
  const { z } = machineAt(s);
  return typeof z === 'number' && Math.abs(z - (s.live.mpo.z ?? NaN)) <= Z_UNSURE_MM ? z : null;
}
