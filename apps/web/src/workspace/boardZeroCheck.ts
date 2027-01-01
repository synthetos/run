/** The board's work zero against the open job's plan, as Run's list and the step bar both show it. */
import { positionEstablished } from '../preview/livePlacement.ts';
import { activeJob } from './jobModel.ts';
import { boardZero, type JobUi, type ZeroPoint } from './jobUi.ts';
import { liveWorkZero } from './liveZero.ts';
import { placementHome } from './switchEvidence.ts';
import { plannedJob } from './zeroAdoption.ts';
import { runZeroCheck, setupPlan } from './zeroPlan.ts';

/** `saved` is the plan stored for the file. A zero set on the board in Run goes before it. */
export function boardZeroCheck(s: JobUi['snapshot'], saved: ZeroPoint | null) {
  const setup = plannedJob(activeJob.value);
  // After a restart the board's saved zeros keep their numbers and stand somewhere else: no plan is matched by them
  // until they are set again or homed by switches (packages/machine positionCount.ts).
  const moved = s !== null && s.positionCount.zeros.length > 0;
  const plan = setup !== activeJob.value || moved ? null : saved;
  const board = boardZero(s);
  const established = s !== null && !moved && positionEstablished({ mpo: {}, pos: {}, home: placementHome(s), overlays: s.overlays });
  const sp = setup === null ? null : setupPlan(setup, liveWorkZero.value);
  return { board, established, sp, zero: runZeroCheck(board, plan, sp, established) };
}

/**
 * The last change on this connection was a Zero, read back from the board. A homing cycle or a set position after
 * it moves the machine's frame, and a new connection clears the notices, so either ends it.
 */
export function zeroSetHere(s: JobUi['snapshot']): boolean {
  const change = s?.notices.change;
  return change?.kind === 'done' && change.workZero !== undefined;
}
