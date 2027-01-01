/** Workspace projection includes its job and probe views. */
import { snapshotOf as project } from './snapshotCore.ts';
import { connectionReads, type ReadsRunning } from './connectionReads.ts';
import { jobView } from './jobSnapshot.ts';
import { probeView } from './probe/view.ts';
import { overrideView, type OverrideView } from './overrides/model.ts';
import { interruptedRest } from './motion/model.ts';
import { motionStopApplies } from './motion/stops.ts';
import { pressWaits } from './motion/unsent.ts';
import { outputsMayBeOn } from './outputsDropped.ts';
import { startReads } from './startReads.ts';
import { liftView, type LiftView } from './stopLift/view.ts';
import type { SessionConfig, SessionState } from './types.ts';
export { SNAPSHOT_STRING_MAX } from './snapshotCore.ts';
export type { JobView } from './snapshotCore.ts';
export type SessionSnapshot = import('./snapshotCore.ts').SessionSnapshot & {
  readonly overrides?: OverrideView | null;
  /** Reads run that a motion or zero press would wait behind, so it is refused (SAFETY §4.5b). */
  readonly connectionReads?: ReadsRunning | null;
  /** The same for Start, which waits for the whole zero of the open file (startReads.ts). */
  readonly startReads?: ReadsRunning | null;
  readonly lift?: LiftView;
  /** Run has no answer that the spindle and coolant are off: the sentence that says so. */
  readonly outputsMayBeOn?: string;
};
export const snapshotOf = (state: SessionState, config?: SessionConfig) => {
  const fullStop = !!config && motionStopApplies(state, config, 'stopJob');
  const core = project(state, { job: jobView, probe: probeView });
  const lastKnown = state.motion?.positionKnown ? { lastKnown: true as const } : {};
  return Object.freeze({
    ...core,
    ...(core.motion !== null && pressWaits(state) ? { motion: Object.freeze({ ...core.motion, waiting: true as const, ...lastKnown }) } : {}),
    overrides: overrideView(state),
    connectionReads: connectionReads(state),
    startReads: startReads(state),
    ...(state.live.interruptedHome ? { interruptedRest: interruptedRest(state) } : {}),
    canStopOrphan: fullStop && state.overlays.includes('ORPHANED_MOTION'),
    fullStop,
    ...(motionUnjudged(state) ? { motionUnjudged: true as const } : {}),
    ...liftView(state, config),
    ...outputsMayBeOn(state),
  });
};

/** Identified for the second time (secondTry.ts): ORPHANED_MOTION is off until the reads end. */
function motionUnjudged({ base, secondTry }: SessionState): boolean {
  return (base === 'IDENTIFYING' || base === 'READING') && (secondTry === 'held' || secondTry === 'running');
}
