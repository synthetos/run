/** The zero the open file cuts from against the open job's plan, as Run's list and the step bar both show it. */
import type { CutSystems } from '@synthetos/gcode';
import { positionEstablished } from '../preview/livePlacement.ts';
import { cutZero } from './cutZero.ts';
import { activeJob } from './jobModel.ts';
import type { JobUi, ZeroPoint } from './jobUi.ts';
import { liveWorkZero } from './liveZero.ts';
import { placementHome } from './switchEvidence.ts';
import { plannedJob } from './zeroAdoption.ts';
import { openAxes } from './zeroAgain.ts';
import { notCompared, runZeroCheck, setupPlan } from './zeroPlan.ts';

/** `saved` is the plan stored for the file. A zero set on the board in Run goes before it. `cuts`: the file's systems. */
export function boardZeroCheck(s: JobUi['snapshot'], saved: ZeroPoint | null, cuts?: CutSystems) {
  const setup = plannedJob(activeJob.value);
  // After a restart the board's saved zeros keep their numbers and stand somewhere else: no plan is matched by them
  // until they are set again or homed by switches (packages/machine openZeros.ts).
  const moved = openAxes(s, cuts).length > 0;
  const plan = setup !== activeJob.value || moved ? null : saved;
  const cut = cutZero(s, cuts);
  const board = cut.zero;
  const established = s !== null && !moved && positionEstablished({ mpo: {}, pos: {}, home: placementHome(s), overlays: s.overlays });
  const sp = setup === null ? null : setupPlan(setup, liveWorkZero.value);
  const check = runZeroCheck(board, plan, sp, established);
  return { board, cut, established, sp, zero: cut.known ? check : notCompared(check, board) };
}
