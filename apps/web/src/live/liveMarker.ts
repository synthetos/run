/**
 * The `liveSession` marker and W6 (ROADMAP P1-05; SAFETY §4.6 lifecycle,
 * §5 W6, H15, T-S17).
 *
 * The marker is written to `device-safety` when a LIVE session starts (and
 * again on `pagehide` and `freeze` while LIVE), one per session, with the board's
 * id once it is known. A clean Disconnect removes this session's own marker; an
 * earlier one goes when the position is settled (settleEarlier). Writing it at LIVE entry, not only at `pagehide`, means a tab
 * that is killed, crashes or is discarded still leaves it behind: an
 * IndexedDB write started in `pagehide` may never commit.
 *
 * On load, a marker or `document.wasDiscarded` shows W6, which overrides the
 * NOT CONNECTED band (shell/SafetyBar.ts). The next connect carries
 * `previousSessionEnded` in the `open` request, so the session adds the
 * UNKNOWN overlay (SAFETY §3). Nothing is sent to the
 * machine from any lifecycle event; `beforeunload` only asks the user to stay
 * while LIVE.
 */
import { boardIds, isBoardId, MAX_PREVIOUS_BOARDS, type PreviousSessions } from '../machine-worker/previousSessionsRpc.ts';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';
import type { DeviceSafetyStore } from './deviceSafety.ts';

export const LIVE_MARKER_KEY = 'liveSession';

export interface LiveMarker {
  readonly since: string;
}

/** This page's own session. `earlier`: the markers that were there before it, until the position is settled. */
interface Current { readonly key: string; id?: string; readonly since: string; earlier: readonly string[] }
const current = new WeakMap<DeviceSafetyStore, Current>();

/** A marker that names a board. `settledFor`: the boards settled in a session that began while it was there; none when it makes no sense. */
interface Marker { readonly row: object; readonly id: string; readonly settledFor: readonly string[] }

/** The marker under `key`, or null when it names no board: a crash before the board answered, or an older Run. */
async function readMarker(store: DeviceSafetyStore, key: string): Promise<Marker | null> {
  const row = await store.get(key);
  if (!row || typeof row !== 'object') return null;
  const { id, settledFor } = row as Record<string, unknown>;
  return isBoardId(id) ? { row, id, settledFor: boardIds(settledFor) ?? [] } : null;
}

/**
 * The boards of the unfinished sessions: empty with none, null when one of them names no board or cannot be read.
 * One marker per session, never a shared list: two tabs may both be live. A pair says that every marker of the first
 * board was there when a session of the second one began that settled its position. No clock is compared.
 */
export async function previousSessions(store: DeviceSafetyStore): Promise<Required<PreviousSessions> | null> {
  try {
    // An older Run's marker names no board. Always read, so a store that cannot be read never counts as empty.
    if (await store.get(LIVE_MARKER_KEY) !== undefined) return null;
    const boards = new Map<string, readonly string[]>();
    for (const key of await store.keys(LIVE_MARKER_KEY)) {
      const marker = await readMarker(store, key);
      if (marker === null) return null;
      const { id, settledFor } = marker;
      boards.set(id, boards.get(id)?.filter((b) => settledFor.includes(b)) ?? settledFor);
    }
    if (boards.size > MAX_PREVIOUS_BOARDS) return null;
    const pairs = [...boards].flatMap(([marked, by]) => by.map((settled) => [marked, settled] as const));
    return { previousBoards: [...boards.keys()], settledBoards: pairs.slice(0, MAX_PREVIOUS_BOARDS) };
  } catch { return null; }
}

export async function previousBoards(store: DeviceSafetyStore): Promise<readonly string[] | null> {
  return (await previousSessions(store))?.previousBoards ?? null;
}

export async function beginLiveMarker(store: DeviceSafetyStore, now: Date): Promise<void> {
  const earlier = await store.keys(LIVE_MARKER_KEY).catch(() => []);
  current.set(store, { key: LIVE_MARKER_KEY + ':' + crypto.randomUUID(), since: now.toISOString(), earlier });
  await markLive(store, now);
}

/** What a snapshot of this page's own session means for the markers: the board's id, and the position settled. */
export function trackLive(store: DeviceSafetyStore, { identity, notices }: Pick<SnapshotMessage['snapshot'], 'identity' | 'notices'>): void {
  const session = current.get(store);
  if (!session) return;
  const id = identity?.id;
  if (!session.id && id?.trim()) {
    session.id = id;
    void store.set(session.key, { since: session.since, id }).catch(() => undefined);
  }
  if (notices.positionSettled) void settleEarlier(store, session).catch(() => undefined);
}

/**
 * Home, Set position or "Position is right" answers for this board's earlier sessions, and for one that names no
 * board (SAFETY §4.6). Nothing else removes an earlier marker. Another board's stays and remembers that this board was
 * settled: it no longer counts for this board, and still does for every other one. Only markers from before this
 * session are touched.
 */
async function settleEarlier(store: DeviceSafetyStore, session: Current): Promise<void> {
  const keys = session.earlier;
  session.earlier = [];
  for (const key of keys) {
    const marker = await readMarker(store, key);
    if (marker === null || marker.id === session.id) await store.delete(key);
    else await settleFor(store, key, marker, session.id).catch(() => undefined);
  }
}

/** A mark that cannot be written leaves the marker counting, and so does the oldest one when the row is full. */
async function settleFor(store: DeviceSafetyStore, key: string, { row, settledFor }: Marker, board: string | undefined): Promise<void> {
  if (!isBoardId(board) || settledFor.includes(board)) return;
  await store.set(key, { ...row, settledFor: [...settledFor, board].slice(-MAX_PREVIOUS_BOARDS) });
}

export async function markLive(store: DeviceSafetyStore, now: Date): Promise<void> {
  const session = current.get(store);
  if (session) return store.set(session.key, { since: session.since, id: session.id });
  await store.set(LIVE_MARKER_KEY, { since: now.toISOString() } satisfies LiveMarker);
}

/** Only a clean Disconnect calls this. */
export async function clearLive(store: DeviceSafetyStore): Promise<void> {
  const session = current.get(store);
  current.delete(store);
  await store.delete(session?.key ?? LIVE_MARKER_KEY);
}

/**
 * The Disconnect button. Only a close the worker CONFIRMED is a clean
 * Disconnect: then the marker is removed and `onClean` returns the page to
 * NOT CONNECTED. A refused, failed or rejected close leaves the session,
 * the marker (W6) and the LIVE controls as they are.
 */
export async function cleanDisconnect(close: () => Promise<{ readonly ok: boolean }>, store: DeviceSafetyStore, onClean: () => void): Promise<boolean> {
  const reply = await close().catch(() => ({ ok: false }));
  if (!reply.ok) return false;
  await clearLive(store).catch(() => undefined);
  onClean();
  return true;
}

/** True when W6 must show: the marker survived, or the browser discarded the page. Unreadable store: W6 (fail safe). */
export async function previousSessionEnded(store: DeviceSafetyStore, wasDiscarded: boolean): Promise<boolean> {
  if (wasDiscarded) return true;
  try {
    return (await previousBoards(store))?.length !== 0;
  } catch {
    return true;
  }
}

export interface LifecycleTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
}

/** Wires `pagehide`, `freeze` and `beforeunload`. Sends nothing to the machine. */
export function installLiveLifecycle(win: LifecycleTarget, doc: LifecycleTarget, store: DeviceSafetyStore, isLive: () => boolean, now: () => Date): void {
  const record = (): void => {
    if (isLive()) void markLive(store, now()).catch(() => undefined);
  };
  win.addEventListener('pagehide', record);
  doc.addEventListener('freeze', record);
  win.addEventListener('beforeunload', (event) => {
    if (!isLive()) return;
    event.preventDefault();
    // Older engines show the prompt only when returnValue is set.
    (event as BeforeUnloadEvent).returnValue = '';
  });
}
