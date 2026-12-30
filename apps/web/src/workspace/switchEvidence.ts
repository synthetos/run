import type { SnapshotMessage } from '../machine-worker/rpc.ts';

type State = SnapshotMessage['snapshot'];

export function switchHomed(s: State | null | undefined): boolean {
  return s?.missingSwitchAxes?.length === 0;
}

/** A manual position can anchor the plan without establishing switch homing. */
export function placementHome(s: State): number {
  return switchHomed(s) || s.notices.position?.by === 'hand' ? 1 : 0;
}

export function zReference(s: State | undefined, homed: boolean | null) {
  const zHomedHere = s?.notices.homedAxes?.includes('z') === true && s.live.home === 1 && !s.overlays.includes('UNKNOWN');
  return { homed: zHomedHere || s?.notices.position?.by === 'hand' || homed, zHomedHere };
}
