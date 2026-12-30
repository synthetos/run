import { NEWER_RECORD } from './recordReaders.ts';
import { hiddenSetup, newerMachines, onDroppedEdit } from './opaqueMachines.ts';
import { browserLibraryCheck, installBrowserWork } from './browserWork.ts';
import { browserWorkRows } from './browserWorkRows.ts';
import { queueSeedCleanup } from './seedCleanup.ts';
import { signal } from '@preact/signals';
import { type RecordsClient } from '../../cloud/recordsClient.ts';
import { storedBinding, type StorageLike } from '../storage.ts';
import { type CloudCache, readCache, saveCache, saveUnderLock, watchCache } from './cloudCache.ts';
import { LIBRARY_NAMES } from './libraryRecords.ts';
import { UNSAVED_RECORD, pendingName, type SyncStatus } from './syncQueue.ts';
/** `browserOnly`: browser originals are available, including items hidden by the account library. */
export interface SyncView { newerMachines?: readonly { id: string; name: string }[]; readFailed?: boolean; pendingLibrary?: readonly string[]; toolNotices?: readonly string[]; pendingProjects?: readonly string[]; unavailable?: 401 | 503; mode: 'local' | 'account'; status: SyncStatus; display: string; notice: string | null; remaining: string[]; browserOnly?: boolean }
export const librarySyncView = signal<SyncView>({ mode: 'local', status: 'saved', display: '', notice: null, remaining: [] });
export const librarySyncActions = { refresh: () => {}, dismiss: () => {}, retry: () => {} };
export function librarySavedText(saved: boolean): string {
  const v = librarySyncView.value;
  if (v.mode === 'local') return saved ? 'Saved in this browser' : 'Not saved. Keep this tab open. Free up space or allow storage, then save again.';
  if (v.status === 'quota') return 'Not saved to your account. Free up space and try again.';
  if (v.status === 'refused') return 'Upload failed. Check the project files and try again.';
  if (v.browserOnly && v.status === 'saved') return 'Saved in this browser';
  return v.status === 'saved' ? 'Saved to your account' : v.status === 'saving' ? 'Saving…' : 'Not saved yet: will retry';
}
const QUOTA_NOTICE = 'Your account storage is full. These changes stayed in this browser. Free up space and try again.';
export interface SyncOptions {
  subject: string; display: string; storage: StorageLike | null; client: RecordsClient; allowed(): boolean;
  projects?: ProjectContext;
  setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void;
}
import { startProjectSync, type ProjectContext } from './projectSync.ts';
import { connectBindings, showBindings } from './syncBindings.ts';
import { PAUSE_NOTICE, syncRunner } from './syncRunner.ts';
import { refusal } from './recordReaders.ts';
import { connectSetup } from './setupSync.ts';

function pendingNotice(cache: CloudCache, offline: 401 | 503) {
  if (!cache.pending.length) return null;
  return offline === 401
    ? 'Your sign-in expired. Pending account edits remain in this browser. Sign in again with the same account.'
    : 'Account sync is unavailable. Pending account edits remain in this browser. Reload Run when the service returns.';
}
function pendingWork(cache: CloudCache) {
  return {
    pendingProjects: cache.pending.flatMap(p => p.kind === 'project' && p.content !== null ? [(p.content as { name: string }).name] : []),
    pendingLibrary: cache.pending.filter(p => !p.cleanup && p.kind !== 'project' && p.kind !== 'setup').map(p => pendingName(cache, p)),
  };
}

/**
 * Owns one account lifetime; stopping restores the browser-only stores. A signed-in page reads and writes account
 * records only: browser originals are copied only on explicit request.
 */
export function startLibrarySync(options: SyncOptions): { stop(): void; wake(): void } {
  const cache = readCache(options.storage, options.subject);
  const bindings = LIBRARY_NAMES.map(name => storedBinding(name)).filter(b => b !== undefined);
  let stopped = false;
  let offline: 401 | 503 | undefined;
  const update = (patch: Partial<SyncView>) => { if (!stopped) librarySyncView.value = { ...librarySyncView.peek(), ...patch, ...pendingWork(cache) }; };
  const persist = () => !stopped && saveCache(options.storage, options.subject, cache);
  const notice = (message: string) => update({ notice: message });
  onDroppedEdit(cache, notice);
  const pendingNames = () => cache.pending.map(p => (p.content as { name?: string } | null)?.name ?? p.id);
  const machinesBinding = bindings.find(b => b.name === 'machines');
  const originals = browserWorkRows(bindings.filter(b => b.name !== 'machines'), [], cache);
  const hiddenLibrary = browserLibraryCheck(originals, cache, () => {
    if (!stopped && !offline) update({ browserOnly: browserOnly() });
  });
  const browserOnly = () => {
    const machines = machinesBinding?.local();
    return hiddenLibrary() || (Array.isArray(machines) && machines.length > 0) || (projects?.local().length ?? 0) > 0;
  };
  const status = (value: SyncStatus) => {
    update({ status: value, browserOnly: browserOnly(), remaining: value === 'quota' ? pendingNames() : [] });
    const current = librarySyncView.peek().notice;
    if (value === 'saved' && (current === QUOTA_NOTICE || current === PAUSE_NOTICE || current?.startsWith(UNSAVED_RECORD))) update({ notice: null });
    if (value === 'quota') notice(QUOTA_NOTICE);
  };
  let previousNumbers = '';
  const show = () => {
    if (stopped) return;
    if (queueSeedCleanup(cache)) persist();
    const toolNotices = showBindings(bindings, cache);
    const machines = newerMachines(cache);
    const previous = librarySyncView.peek();
    if (JSON.stringify(machines) !== JSON.stringify(previous.newerMachines ?? [])) update({ newerMachines: machines });
    if (previous.notice === NEWER_RECORD && !machines.length && !hiddenSetup(cache)) update({ notice: null });
    const key = toolNotices.join('\n');
    if (key !== previousNumbers) { previousNumbers = key; update({ toolNotices }); }
    projects?.show(); setup.show();
  };
  const change = () => {
    if (stopped) return;
    if (offline) { update({ notice: pendingNotice(cache, offline) }); return; }
    status(librarySyncView.peek().status === 'quota' ? 'quota' : 'saving'); show(); wake();
  };
  const projects = options.projects === undefined ? undefined : startProjectSync({ subject: options.subject, context: options.projects, cache, allowed: options.allowed, persist, change, notice });
  // The setup wizard's record (setupSync.ts): shown with the rest; the runner's change means the account was read.
  const setup = connectSetup(cache, { persist, change });
  const uninstall = installBrowserWork({ ...options, cache, change,
    persist: () => !stopped && saveUnderLock(options.storage, options.subject, cache),
    rows: () => browserWorkRows(bindings, projects?.local() ?? [], cache) });
  const unwatch = watchCache(options.storage, options.subject, cache, change);
  const detach = () => { unwatch(); uninstall(); for (const b of bindings) b.disconnect(); setup.stop(); };
  const writesBlocked = () => ['quota', 'refused'].includes(librarySyncView.peek().status);
  const runner = syncRunner({ ...options, cache, writesBlocked, readFailed: readFailed => update({ readFailed }), hooks: { persist, change: () => { update({}); show(); setup.refreshed(); }, notice, ...(projects ? { prepare: projects.prepare } : {}) }, status,
    ...(projects ? { cleanup: projects.cleanup } : {}), unavailable(code) {
      offline = code;
      detach();
      projects?.fallback();
      librarySyncView.value = { mode: 'local', status: 'saved', display: '', notice: pendingNotice(cache, offline), ...pendingWork(cache), remaining: [], unavailable: code };
    },
  });
  function wake(): void { if (stopped || offline) return; projects?.wake(); runner.wake(); }
  librarySyncView.value = { mode: 'account', ...pendingWork(cache), status: cache.pending.length ? 'saving' : 'saved', display: options.display, notice: null, remaining: [], browserOnly: browserOnly() };
  const machines = machinesBinding?.local();
  if (Array.isArray(machines)) for (const machine of machines) { const issue = refusal('machine', machine); if (issue !== null) notice(issue); }
  connectBindings(bindings, cache, { persist, change, notice });
  if (queueSeedCleanup(cache)) persist();
  show();
  librarySyncActions.refresh = () => { if (!stopped && !offline) runner.refresh(); };
  librarySyncActions.dismiss = () => update({ notice: null, remaining: [], toolNotices: [] });
  librarySyncActions.retry = () => { if (offline) return; update({ status: 'saving' }); wake(); };
  wake();
  function stop(): void {
    if (stopped) return;
    stopped = true;
    runner.stop();
    if (!offline) detach();
    projects?.stop();
    librarySyncView.value = { mode: 'local', status: 'saved', display: '', notice: null, remaining: [] };
  }
  return { wake, stop };
}
