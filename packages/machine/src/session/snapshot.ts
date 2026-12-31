/** Workspace projection includes its job and probe views. */
import { snapshotOf as project } from './snapshotCore.ts';
import { jobView } from './jobSnapshot.ts';
import { probeView } from './probe/view.ts';
import { overrideView, type OverrideView } from './overrides/model.ts';
import { interruptedRest } from './motion/model.ts';
import { motionStopApplies } from './motion/stops.ts';
import type { SessionConfig, SessionState } from './types.ts';
export { SNAPSHOT_STRING_MAX } from './snapshotCore.ts';
export type { JobView } from './snapshotCore.ts';
export type SessionSnapshot = import('./snapshotCore.ts').SessionSnapshot & { readonly overrides?: OverrideView | null };
export const snapshotOf = (state: SessionState, config?: SessionConfig) => {
  const fullStop = !!config && motionStopApplies(state, config, 'stopJob');
  return Object.freeze({
    ...project(state, { job: jobView, probe: probeView }),
    overrides: overrideView(state),
    ...(state.live.interruptedHome ? { interruptedRest: interruptedRest(state) } : {}),
    canStopOrphan: fullStop && state.overlays.includes('ORPHANED_MOTION'),
    fullStop,
    ...(motionUnjudged(state) ? { motionUnjudged: true as const } : {}),
  });
};

/** Identified again (secondTry.ts), or read on after Stop job (stopWish.ts): ORPHANED_MOTION is off until the reads end. */
function motionUnjudged({ base, secondTry, probe }: SessionState): boolean {
  return (base === 'IDENTIFYING' || base === 'READING') && (secondTry === 'held' || secondTry === 'running' || probe?.stoppedByMotion === true);
}
