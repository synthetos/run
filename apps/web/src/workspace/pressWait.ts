import type { SnapshotMessage } from '../machine-worker/rpc.ts';
import { positionReason } from './manualPosition.ts';
import type { LiveView } from './model.ts';

type Snapshot = SnapshotMessage['snapshot'];

export const SETTING_UP = 'Setting up the connection…';
export const CHECKING_FILE = 'Checking the file…';
const READING = 'Wait a moment.';

/** A press is under way and moves nothing: a change (a zero, an offset), or a move not sent yet. */
export function stillWait(motion: Snapshot['motion'] | undefined): string | null {
  return motion?.waiting || motion?.op === 'change' ? READING : null;
}

/**
 * Why Start and the presses that move the machine or change where zero is are off for a moment, or null (SAFETY
 * §4.5b): a press now would be refused, never kept for later. It is only ever a button's title: nothing appears or
 * moves for it.
 */
export function pressWait(s: Snapshot | null | undefined): string | null {
  return readsWait(s) ?? (s?.job?.phase === 'loading' ? CHECKING_FILE : null);
}

/** The connection's reads alone: Spindle on and coolant on stay available while a file is checked. */
export function readsWait(s: Snapshot | null | undefined): string | null {
  if (!s?.connectionReads) return null;
  return s.connectionReads === 'setup' ? SETTING_UP : READING;
}

export function viewWait(view: LiveView | null): string | null {
  return pressWait(view?.message?.snapshot);
}

/** Why a jog, step or hold, cannot start now: `why` for the button, `line` only when the wait does not end by itself. */
export function jogWait(view: LiveView | null): { readonly why: string | null; readonly line: string | null } {
  const why = viewWait(view);
  if (why !== null) return { why, line: null };
  const stale = positionReason(view);
  const awaiting = view?.message?.snapshot.live.awaitingAxes;
  return { why: stale, line: awaiting === undefined || awaiting === 'retry' ? stale : null };
}
