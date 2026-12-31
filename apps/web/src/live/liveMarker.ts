/**
 * The `liveSession` marker and W6 (ROADMAP P1-05; SAFETY §4.6 lifecycle,
 * §5 W6, H15, T-S17).
 *
 * The marker is written to `device-safety` when a LIVE session starts (and
 * again on `pagehide` and `freeze` while LIVE), and removed only by a clean
 * Disconnect. Writing it at LIVE entry, not only at `pagehide`, means a tab
 * that is killed, crashes or is discarded still leaves it behind: an
 * IndexedDB write started in `pagehide` may never commit.
 *
 * On load, a marker or `document.wasDiscarded` shows W6, which overrides the
 * NOT CONNECTED band (shell/SafetyBar.ts). The next connect carries
 * `previousSessionEnded` in the `open` request, so the session adds the
 * UNKNOWN overlay (SAFETY §3), and replaces the marker. Nothing is sent to the
 * machine from any lifecycle event; `beforeunload` only asks the user to stay
 * while LIVE.
 */
import type { DeviceSafetyStore } from './deviceSafety.ts';

export const LIVE_MARKER_KEY = 'liveSession';

export interface LiveMarker {
  readonly since: string;
}

interface Current { key: string; id?: string; since: string }
const current = new WeakMap<DeviceSafetyStore, Current>();

// Never update a shared list with a read/modify/write: two tabs may both
// be live. Freeze the prior identities before this connection's first write.
export async function previousBoards(store: DeviceSafetyStore): Promise<readonly string[] | null> {
  try {
    const keys = await store.keys(LIVE_MARKER_KEY);
    if (await store.get(LIVE_MARKER_KEY) !== undefined) return null;
    const ids = new Set<string>();
    for (const key of keys) {
      const row = await store.get(key);
      if (!row || typeof row !== 'object' || !('id' in row) || typeof row.id !== 'string' || !row.id.trim()) return null;
      ids.add(row.id);
    }
    return [...ids];
  } catch { return null; }
}

export async function beginLiveMarker(store: DeviceSafetyStore, now: Date): Promise<void> {
  current.set(store, { key: LIVE_MARKER_KEY + ':' + crypto.randomUUID(), since: now.toISOString() });
  await markLive(store, now);
}

export function identifyLive(store: DeviceSafetyStore, id: string | undefined) {
  const session = current.get(store);
  if (!session || session.id || !id?.trim()) return;
  session.id = id;
  void store.set(session.key, { since: session.since, id }).catch(() => undefined);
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
