import type { SnapshotMessage } from '../machine-worker/rpc.ts';
import { POSITION_STALE, positionReason } from './manualPosition.ts';
import type { LiveView } from './model.ts';

type Snapshot = SnapshotMessage['snapshot'];

export const SETTING_UP = 'Setting up the connection…';
export const CHECKING_FILE = 'Checking the file…';
const WAITS = { setup: SETTING_UP, read: 'Wait a moment.', silent: POSITION_STALE } as const;

/** A press is under way and moves nothing: a change (a zero, an offset), or a move not sent yet. */
export function stillWait(motion: Snapshot['motion'] | undefined): string | null {
  return motion?.waiting || motion?.op === 'change' ? WAITS.read : null;
}

/**
 * Why Start and the presses that move the machine or change where zero is are off for a moment, or null (SAFETY
 * §4.5b): a press now would be refused, never kept for later. It is only ever a button's title: nothing appears or
 * moves for it.
 */
export function pressWait(s: Snapshot | null | undefined): string | null {
  return readsWait(s) ?? (s?.job?.phase === 'loading' ? CHECKING_FILE : null);
}

/** What Start waits for: also the rest of the open file's zero, and a change that is still being checked. */
export const startReads = (s: Snapshot | null | undefined): keyof typeof WAITS | null => s?.startReads ?? s?.connectionReads ?? null;

/** While the reports stay away the session refuses Start too. */
export function startWait(s: Snapshot | null | undefined): string | null {
  const reads = startReads(s);
  if (reads !== null) return WAITS[reads];
  return s?.overlays.includes('STALE') ? POSITION_STALE : pressWait(s);
}

/** The reason as a line beside Start, only when the wait does not end by itself. */
export const startLine = (why: string | null): string | null => (why === POSITION_STALE ? why : null);

/** The connection's reads alone: Spindle on and coolant on stay available while a file is checked. */
export function readsWait(s: Snapshot | null | undefined): string | null {
  return s?.connectionReads ? WAITS[s.connectionReads] : null;
}

export function viewWait(view: LiveView | null): string | null {
  return pressWait(view?.message?.snapshot);
}

/** Why a jog, step or hold, cannot start now: `why` for the button, `line` only when the wait does not end by itself. */
export function jogWait(view: LiveView | null): { readonly why: string | null; readonly line: string | null } {
  const why = viewWait(view);
  if (why !== null) return { why, line: why === POSITION_STALE ? why : null };
  const stale = positionReason(view);
  const awaiting = view?.message?.snapshot.live.awaitingAxes;
  return { why: stale, line: awaiting === undefined || awaiting === 'retry' ? stale : null };
}
