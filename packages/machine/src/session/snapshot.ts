/** Workspace projection includes its job and probe views. */
import { snapshotOf as project } from './snapshotCore.ts';
import { connectionReads, type ReadsRunning } from './connectionReads.ts';
import { jobView } from './jobSnapshot.ts';
import { probeView } from './probe/view.ts';
import { overrideView, type OverrideView } from './overrides/model.ts';
import { interruptedRest } from './motion/model.ts';
import { motionStopApplies } from './motion/stops.ts';
import { pressWaits } from './motion/unsent.ts';
import type { SessionConfig, SessionState } from './types.ts';
export { SNAPSHOT_STRING_MAX } from './snapshotCore.ts';
export type { JobView } from './snapshotCore.ts';
export type SessionSnapshot = import('./snapshotCore.ts').SessionSnapshot & { readonly overrides?: OverrideView | null; /** Reads run that a motion or zero press would wait behind, so it is refused (SAFETY §4.5b). */ readonly connectionReads?: ReadsRunning | null };
export const snapshotOf = (state: SessionState, config?: SessionConfig) => {
  const fullStop = !!config && motionStopApplies(state, config, 'stopJob');
  const core = project(state, { job: jobView, probe: probeView });
  return Object.freeze({
    ...core,
    ...(core.motion !== null && pressWaits(state) ? { motion: Object.freeze({ ...core.motion, waiting: true as const }) } : {}),
    overrides: overrideView(state),
    connectionReads: connectionReads(state),
    ...(state.live.interruptedHome ? { interruptedRest: interruptedRest(state) } : {}),
    canStopOrphan: fullStop && state.overlays.includes('ORPHANED_MOTION'),
    fullStop,
  });
};
