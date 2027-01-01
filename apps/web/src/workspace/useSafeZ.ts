/** Tells this tab's worker the choice for the lift after Stop job: on each link, and whenever the choice changes. */
import { useLayoutEffect } from 'preact/hooks';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';
import { selectedMachine } from './machineBeds.ts';
import type { LiveActions } from './model.ts';
import { SAFE_Z_KEY, safeZChanges, safeZSetting } from './safeZChoice.ts';

function otherTab(event: StorageEvent): void {
  if (event.key === null || event.key.includes(SAFE_Z_KEY)) safeZChanges.value++;
}

export function useSafeZ(actions: LiveActions | null | undefined, snapshot: SnapshotMessage['snapshot'] | undefined): void {
  const changes = safeZChanges.value;
  const machine = selectedMachine.value;
  const bind = actions?.bindLift;
  const board = snapshot?.lift === undefined ? undefined : snapshot.identity?.id;
  useLayoutEffect(() => {
    addEventListener('storage', otherTab);
    return () => removeEventListener('storage', otherTab);
  }, []);
  useLayoutEffect(() => {
    const setting = safeZSetting(snapshot, machine);
    if (setting !== null) bind?.(setting);
  }, [bind, snapshot?.epoch, board, machine?.id, machine?.revision, machine?.boardId, changes]);
}
