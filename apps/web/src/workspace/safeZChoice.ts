/**
 * The choice for the lift after Stop job (SAFETY §4.4a Safe Z). It is kept in this browser, for one machine and one
 * board, and never comes from an account. Without a choice it is Automatic. A record that cannot be read counts as
 * Off: it may have said so.
 */
import { signal } from '@preact/signals';
import { isLiftChoice, type LiftChoice, type LiftSetting } from '../machine-worker/liftMessage.ts';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';
import { canEdit, memberKey } from '../memberScope.ts';
import type { StorageLike } from './storage.ts';

export const SAFE_Z_KEY = 'run.safeZ.';

type Board = SnapshotMessage['snapshot'];
type Machine = { readonly id: string; readonly boardId?: string | undefined; readonly revision?: number | undefined };

/** Counts the changes of any choice, here or in another tab. */
export const safeZChanges = signal(0);
/** Choices this browser refused to store: they last for this page. */
const unsaved = new Map<string, LiftChoice>();

function disk(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const keyOf = (machine: string, board: string): string => memberKey(`${SAFE_Z_KEY}${encodeURIComponent(machine)}.${encodeURIComponent(board)}`);

/** True when a choice was made for this machine and board: the board could lift then. */
export function hasSafeZChoice(machine: string, board: string, storage: StorageLike | null = disk()): boolean {
  const key = keyOf(machine, board);
  try {
    return unsaved.has(key) || (storage?.getItem(key) ?? null) !== null;
  } catch {
    return false;
  }
}

export function safeZChoice(machine: string, board: string, storage: StorageLike | null = disk()): LiftChoice {
  const key = keyOf(machine, board);
  const here = unsaved.get(key);
  if (here !== undefined) return here;
  try {
    if (storage === null) return 'off';
    const raw = storage.getItem(key);
    if (raw === null) return 'automatic';
    const value: unknown = JSON.parse(raw);
    return isLiftChoice(value) ? value : 'off';
  } catch {
    return 'off';
  }
}

export function chooseSafeZ(machine: string, board: string, choice: LiftChoice, storage: StorageLike | null = disk()): void {
  if (!canEdit()) return;
  const key = keyOf(machine, board);
  unsaved.delete(key);
  try {
    if (storage === null) unsaved.set(key, choice);
    else storage.setItem(key, JSON.stringify(choice));
  } catch {
    unsaved.set(key, choice);
  }
  safeZChanges.value++;
}

/** True when the machine record may be used with this board: it is bound to it, or to none. */
export function machineFits(machine: Machine | null, board: string): machine is Machine {
  return machine !== null && (machine.boardId === undefined || machine.boardId === board);
}

/** What the worker is told for this link, or null on a board that may not lift. Without a fitting machine: Off. */
export function safeZSetting(snapshot: Board | undefined, machine: Machine | null, storage?: StorageLike | null): Omit<LiftSetting, 'sequence'> | null {
  const board = snapshot?.identity?.id;
  if (snapshot?.lift === undefined || !board) return null;
  const link = { epoch: snapshot.epoch, board };
  if (!machineFits(machine, board)) return { ...link, profile: 'none', revision: 0, choice: 'off' };
  return { ...link, profile: machine.id, revision: machine.revision ?? 1, choice: safeZChoice(machine.id, board, storage) };
}
