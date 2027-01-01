/**
 * Why A is not jogged now (SAFETY §4.5b). A has steps in degrees and no Hold. While the board counts A as a length
 * (`$aam` 3) the same number turns it by another angle, so nothing is sent. Pure.
 */
import type { Decision } from '@synthetos/safety';
import { rotaryAvailable, rotaryConfigured, rotaryLength, rotaryMode } from '../homedAxes.ts';
import type { JogFeed, SessionState } from '../types.ts';
import { TOOL_CHANGE_JOG_A } from './limits.ts';
import { deny } from './model.ts';

const SET_STANDARD = 'Set A to Standard on the Board page.';

export function rotaryRefusal(s: SessionState, axes: JogFeed['axes'], distanceMm: number | null): Decision | undefined {
  if (axes.a === undefined) return undefined;
  // Review N2 (2026-11-08): Resume returns X, Y and Z to where the job stopped, never A.
  if (s.job?.phase === 'toolChange') return deny(TOOL_CHANGE_JOG_A, 'Jog X, Y or Z, or stop the job.');
  if (!rotaryConfigured(s)) return deny('Choose a machine on the Job page first.', 'Choose an axis.');
  if (rotaryMode(s) === null) return deny('The board has not reported its A axis yet.', 'Wait a moment.');
  if (rotaryLength(s)) return deny('The board counts A as a length.', SET_STANDARD);
  if (!rotaryAvailable(s)) return deny('A is off on the board.', SET_STANDARD);
  return distanceMm === null ? deny('A turns in steps only.', 'Choose a step.') : undefined;
}
