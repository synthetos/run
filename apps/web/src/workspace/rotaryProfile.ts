import { useLayoutEffect } from 'preact/hooks';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';
import type { LiveActions } from './model.ts';
import { selectedMachine } from './machineBeds.ts';

type Board = SnapshotMessage['snapshot'];

export function rotaryBoard(board: Board | undefined, machine: Pick<NonNullable<typeof selectedMachine.value>, 'axes' | 'boardId'> | null): string | null {
  const id = board?.identity?.id;
  if (!id || board?.overlays.includes('LOST') || !machine?.axes?.a) return null;
  return machine.boardId === id ? id : null;
}

/** A change of profile or revision retires even a binding for the same board.
 * The worker receives no account data or profile identifier. */
export function useRotaryProfile(actions: LiveActions | null | undefined, snapshot: Board | undefined): void {
  const machine = selectedMachine.value;
  const board = rotaryBoard(snapshot, machine);
  const epoch = snapshot?.epoch;
  const bind = actions?.bindRotary;
  useLayoutEffect(() => {
    if (epoch !== undefined) bind?.(epoch, board);
  }, [bind, epoch, board, machine?.id, machine?.revision]);
}
