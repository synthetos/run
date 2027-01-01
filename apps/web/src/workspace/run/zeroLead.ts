/**
 * What leads in the question about a move past travel (C41). The board's work zero is not the plan's: setting it, or
 * first the system the file cuts in. When the two cannot be compared nobody knows whether the zero is the cause: then
 * homing the axis leads. Without homing the zero leads until it is set here in every system the file cuts in,
 * whatever system the board is in; after that it cannot help again, and no button leads (WK-3).
 */
import type { CutSystems } from '@synthetos/gcode';
import { notZeroedHere, systemToSelect } from '../cutZero.ts';
import type { JobUi } from '../jobUi.ts';

interface Zero {
  readonly state: 'match' | 'differs' | 'unknown';
  readonly comparable: boolean;
  readonly hasPlan: boolean;
}

export interface ZeroLead {
  readonly zeroFirst: boolean;
  /** The file's system, when the board is in another: it comes before the zero. */
  readonly select: string | null;
  /** False when the board's work zero cannot be held against a plan. */
  readonly compared: boolean;
}

export function zeroLead(s: JobUi['snapshot'], cuts: CutSystems | undefined, { zero, homeable }: { readonly zero: Zero; readonly homeable: boolean }): ZeroLead {
  const select = systemToSelect(s, cuts);
  const compared = zero.state !== 'differs' || (zero.comparable && zero.hasPlan);
  const zeroFirst = compared || select !== null ? zero.state !== 'match' : !homeable && notZeroedHere(s, cuts).length > 0;
  return { zeroFirst, select, compared };
}
