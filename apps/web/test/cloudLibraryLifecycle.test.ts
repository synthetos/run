import { afterEach, describe, expect, it, vi } from 'vitest';
import { filesClient } from '../src/cloud/filesClient.ts';
import { RecordsError, recordsClient } from '../src/cloud/recordsClient.ts';
import { emptyCache, readCache, saveCache } from '../src/workspace/cloud/cloudCache.ts';
import { librarySavedText, librarySyncActions, librarySyncView, startLibrarySync } from '../src/workspace/cloud/librarySync.ts';
import { RECORD_KINDS } from '../src/workspace/cloud/recordReaders.ts';
import { enqueue } from '../src/workspace/cloud/syncQueue.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { loadStoredLibraries, stored, storedBinding, type StorageLike } from '../src/workspace/storage.ts';
import { client, memory, rec, settle, tool } from './cloudLibraryFixtures.ts';

// This tree-only test exercises notice actions; the shared DOM lifecycle is tested in dialogDismiss.test.ts.
vi.mock('../src/workspace/dialogs/useDialogDismiss.ts', () => ({
  useDialogDismiss: () => ({ ref: { current: null } }),
}));

afterEach(() => vi.restoreAllMocks());

const stops: (() => void)[] = []; afterEach(() => { for (const stop of stops.splice(0)) stop(); });
function setup(api = client(), storage = memory()) {
  const local = stored('tools.v2', [{ tool, number: 8, store: null }], (v): v is { tool: typeof tool; number: number; store: null }[] => Array.isArray(v), () => storage);
  loadStoredLibraries(); let allowed = true;
  const scheduled: (() => void)[] = [];
  const sync = startLibrarySync({ subject: 'alice', display: '@alice', storage, client: api, allowed: () => allowed, setTimeout: fn => { scheduled.push(fn); return 1; }, clearTimeout: () => {} });
  stops.push(sync.stop); return { local, sync, api, storage, scheduled, pause: () => { allowed = false; sync.wake(); }, resume: () => { allowed = true; sync.wake(); } };
}

describe('storage backend lifetime', () => {
  it('a failed background read preserves quota and pending work until an explicit retry', async () => {
    const r = setup(); await settle();
    vi.mocked(r.api.put).mockRejectedValueOnce(new RecordsError(413));
    r.local.set([...SEED_TOOLS.map(e => ({ ...e, store: null })), { tool, number: 8, store: null }]);
    await settle();
    vi.mocked(r.api.list).mockRejectedValueOnce(Error('offline'));
    librarySyncActions.refresh(); await settle();
    expect(librarySyncView.value).toMatchObject({ status: 'quota', readFailed: true });
    librarySyncActions.refresh(); await settle();
    expect(librarySyncView.value).toMatchObject({ status: 'quota', readFailed: false });
    expect(r.api.put).toHaveBeenCalledOnce();
  });
  it('rereads account heads when the sync gate reopens and when the review opens', async () => {
    const api = client();
    let heads = [rec()];
    vi.mocked(api.list).mockImplementation(async k => k === 'tool' ? heads : []);
    const r = setup(api); await settle();
    const names = () => r.local.value.value.map(e => e.tool.name);
    expect(names()).toContain(tool.name);
    r.pause();
    heads = [rec({ ...tool, name: 'Updated' }, 2)];
    r.sync.wake(); await settle();
    expect(names()).toContain(tool.name);
    r.resume(); await settle();
    expect(names()).toContain('Updated');
    heads = [];
    librarySyncActions.refresh(); await settle();
    expect(names()).not.toContain('Updated');
  });
});

describe('storage fallback', () => {
  it('a legacy 503 keeps queued edits through fallback and reload', async () => {
    const r = setup(); await settle();
    vi.mocked(r.api.put).mockRejectedValueOnce(new RecordsError(503));
    r.local.set([...SEED_TOOLS.map(e => ({ ...e, store: null })), { tool, number: 8, store: null }]);
    await settle();
    expect(librarySyncView.value.mode).toBe('local');
    expect(readCache(r.storage, 'alice').pending[0]?.id).toBe(tool.id);
    r.sync.stop();
    const fresh = setup(client(), r.storage); await settle();
    expect(fresh.api.put).toHaveBeenCalledOnce();
    expect(readCache(r.storage, 'alice').pending).toHaveLength(0);
  });
  it.each(['record', 'file'])('a paused %s write stays queued and resumes without a reload', async kind => {
    const fetch = async () => Response.json({ error: 'writes_paused' }, { status: 503 });
    const r = setup(); await settle();
    const signal = new AbortController().signal;
    const error = await (kind === 'record'
      ? recordsClient(fetch).put('tool', tool.id, null, tool, signal)
      : filesClient(fetch).put('a'.repeat(64), new Blob(), signal)).catch(e => e);
    vi.mocked(r.api.put).mockRejectedValueOnce(error);
    r.local.set([...SEED_TOOLS.map(e => ({ ...e, store: null })), { tool, number: 8, store: null }]);
    await settle();
    expect(librarySyncView.value.mode).toBe('account');
    expect(librarySyncView.value.notice).toContain('Pending edits stay in this browser');
    expect(readCache(r.storage, 'alice').pending[0]?.id).toBe(tool.id);
    r.sync.wake(); await settle();
    expect(r.api.put).toHaveBeenCalledOnce();
    r.scheduled[0]!(); await settle();
    expect(r.api.put).toHaveBeenCalledTimes(2);
    expect(readCache(r.storage, 'alice').pending).toHaveLength(0);
    expect(librarySyncView.value).toMatchObject({ notice: null, status: 'saved' });
  });
  it('a signed-in page shows account records only, never uploads a browser-only record, and switches back on sign-out', async () => {
    const api = client(); vi.mocked(api.list).mockImplementation(async kind => kind === 'tool' ? [rec({ ...tool, id: 'acct.one', name: 'Account tool' })] : []);
    const r = setup(api); await settle();
    expect(r.api.put).not.toHaveBeenCalled(); expect('ask' in librarySyncView.value).toBe(false);
    expect(r.local.value.value.map(e => e.tool.id)).toContain('acct.one'); expect(r.local.value.value.map(e => e.tool.id)).not.toContain(tool.id);
    expect(storedBinding('tools.v2')?.local()).toEqual([{ tool, number: 8, store: null }]);
    expect(librarySavedText(true)).toBe('Saved in this browser'); r.sync.stop(); expect(r.local.value.value[0]?.tool.name).toBe('My tool');
    expect(librarySavedText(true)).toBe('Saved in this browser'); expect(librarySavedText(false)).toContain('Free up space or allow storage');
  });
  it('says "Saved in this browser" while a local-only machine is listed beside the account records', async () => {
    const storage = memory();
    const profiles = stored('machines', [{ id: 'machine.local', name: 'Garage router', templateId: 'custom', drive: 'any', travel: { x: 100, y: 100, z: 50 }, spindle: '', createdAt: '2026-11-16T12:00:00Z' }], (v): v is unknown[] => Array.isArray(v), () => storage);
    const r = setup(client(), storage); await settle();
    expect(r.api.put).not.toHaveBeenCalled();
    expect(librarySavedText(true)).toBe('Saved in this browser');
    expect(profiles.value.value).toMatchObject([{ id: 'machine.local' }]);
  });
  it.each([401, 503])('falls back to the browser on %i', async status => {
    const api = client(); vi.mocked(api.list).mockRejectedValue(new RecordsError(status)); const r = setup(api); await settle();
    expect(librarySyncView.value.mode).toBe('local'); expect(r.local.value.value[0]?.tool.id).toBe(tool.id);
  });
  it('reads the account cache first and pauses pending writes until resumed', async () => {
    const storage = memory(); const cache = emptyCache(); cache.records = [rec({ ...tool, name: 'Cached' })]; saveCache(storage, 'alice', cache);
    const api = client(); vi.mocked(api.list).mockImplementation(async kind => kind === 'tool' ? cache.records : []);
    const r = setup(api, storage); expect(r.local.value.value.some(e => e.tool.name === 'Cached')).toBe(true); await settle();
    r.pause(); r.local.set(r.local.value.value.map(e => e.tool.id === tool.id ? { ...e, tool: { ...e.tool, name: 'Offline edit' } } : e)); expect(api.put).not.toHaveBeenCalled(); expect(librarySavedText(true)).toBe('Saving…');
    r.resume(); await settle(); expect(api.put).toHaveBeenCalledOnce();
  });
  it('clears the storage-full notice after a successful retry without dismissal', async () => {
    const r = setup(); await settle();
    vi.mocked(r.api.put).mockRejectedValueOnce(new RecordsError(413));
    r.local.set([...SEED_TOOLS.map(e => ({ ...e, store: null })), { tool, number: 8, store: null }]);
    await settle();
    expect(librarySyncView.value.notice).toContain('storage is full');
    librarySyncActions.retry(); await settle();
    expect(librarySyncView.value).toMatchObject({ status: 'saved', notice: null, remaining: [] });
  });
  it('retains pending edits offline and retries; quota lists what stayed local', async () => {
    const api = client(); const r = setup(api); await settle(); vi.mocked(api.put).mockRejectedValueOnce(Error('offline'));
    r.local.set([...SEED_TOOLS.map(e => ({ ...e, store: null })), { tool, number: 8, store: null }]); await settle(); expect(librarySavedText(true)).toBe('Not saved yet: will retry'); expect(r.scheduled).toHaveLength(1);
    vi.mocked(api.put).mockRejectedValueOnce(new RecordsError(413)); r.scheduled[0]!(); await settle(); expect(librarySyncView.value.remaining).toEqual(['My tool']);
    librarySyncActions.dismiss(); expect(librarySyncView.value.notice).toBeNull(); librarySyncActions.retry(); await settle(); expect(librarySyncView.value.status).toBe('saved');
  });
});

describe('page-side safety gating and identity isolation', () => {
  it('uses the cloudSync matrix for every paused state and resumes on idle', async () => {
    const { accountIdentity } = await import('../src/live/account.ts');
    const { mountLibrarySync } = await import('../src/workspace/cloud/mount.ts');
    const { createWorkspaceModel, INITIAL_LIVE_VIEW } = await import('../src/workspace/model.ts');
    const model = createWorkspaceModel(); const fetch = vi.fn(async () => Response.json({ records: [] }));
    vi.stubGlobal('fetch', fetch); vi.stubGlobal('localStorage', memory());
    for (const base of ['PREAMBLE', 'RUNNING', 'HOLD_REQUESTED', 'HELD', 'BARRIER_DRAINING', 'END_HOLDBACK', 'STOPPING_JOB']) {
      accountIdentity.value = null;
      model.live.value = { ...INITIAL_LIVE_VIEW, message: { snapshot: { base, overlays: [] } } as never };
      const stop = mountLibrarySync(model, 'staging.run.synthetos.com');
      accountIdentity.value = { subject: 'usr_a', display: '@a' }; await settle(); expect(fetch).not.toHaveBeenCalled();
      // One list request per record kind on each account's first read.
      model.live.value = INITIAL_LIVE_VIEW; await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(RECORD_KINDS.length));
      accountIdentity.value = { subject: 'usr_b', display: '@b' }; await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2 * RECORD_KINDS.length));
      accountIdentity.value = null; stop(); fetch.mockClear();
    }
    mountLibrarySync(model, 'run.synthetos.com')(); expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it('renders quota notices and never a copy prompt', async () => {
    const { h } = await import('preact'); const { renderToString } = await import('preact-render-to-string');
    const { LibrarySyncNotice } = await import('../src/workspace/cloud/SyncNotice.tsx');
    librarySyncView.value = { mode: 'account', display: '@alice', status: 'saved', notice: null, remaining: [] };
    expect(renderToString(h(LibrarySyncNotice, null))).not.toContain('Copy');
    librarySyncView.value = { ...librarySyncView.value, status: 'quota', notice: 'Full', remaining: ['Local tool'] };
    const quota = renderToString(h(LibrarySyncNotice, null)); expect(quota).toContain('Local tool'); expect(quota).toContain('Try again'); expect(quota).toContain('Dismiss');
    librarySyncView.value = { ...librarySyncView.value, status: 'saved', remaining: [] };
    expect(renderToString(h(LibrarySyncNotice, null))).not.toContain('Try again');
  });
});

describe('sync lifecycle interruptions', () => {
  const stops: (() => void)[] = [];
  afterEach(() => { stops.splice(0).forEach(stop => stop()); vi.unstubAllGlobals(); });
  function start(api = client(), cache = emptyCache(), storage: StorageLike | null = memory()) {
    const local = stored('tools.v2', [{ tool, number: 8, store: null }], (v): v is { tool: typeof tool; number: number; store: null }[] => Array.isArray(v), () => storage);
    loadStoredLibraries(); saveCache(storage, 'test', cache); let allowed = true; const scheduled: (() => void)[] = [];
    const sync = startLibrarySync({ subject: 'test', display: '@test', storage, client: api, allowed: () => allowed, setTimeout: fn => { scheduled.push(fn); return 1; }, clearTimeout: () => {} });
    stops.push(sync.stop);
    return { sync, local, api, storage, scheduled, pause: () => { allowed = false; sync.wake(); }, resume: () => { allowed = true; sync.wake(); } };
  }
  it.each(['first', 'second', 'error'] as const)('ignores a delayed %s refresh after stop', async phase => {
    let finish!: () => void; const wait = new Promise<void>(resolve => { finish = resolve; }); const api = client();
    vi.mocked(api.list).mockImplementation(async kind => { if (phase !== 'second' || kind === 'material') await wait; if (phase === 'error') throw Error(); return []; });
    const r = start(api); await settle(); r.sync.stop(); finish(); await settle();
    expect(librarySyncView.value.mode).toBe('local'); expect(r.local.value.value[0]?.tool.id).toBe(tool.id);
    librarySyncActions.dismiss();
  });
  it('reschedules a refresh interrupted by a rapid pause and resume', async () => {
    let finish!: () => void; const wait = new Promise<void>(resolve => { finish = resolve; }); const api = client();
    vi.mocked(api.list).mockImplementationOnce(async () => { await wait; return []; });
    const r = start(api); r.pause(); r.resume(); finish(); await settle();
    expect(r.scheduled).toHaveLength(1); r.scheduled[0]!(); await settle(); expect(api.list).toHaveBeenCalledTimes(RECORD_KINDS.length + 1);
  });
  it.each([Error('offline'), new RecordsError(500)])('retries failed refreshes', async error => {
    const api = client(); vi.mocked(api.list).mockRejectedValueOnce(error); const r = start(api); await settle();
    expect(librarySyncView.value.status).toBe('retry'); expect(r.scheduled).toHaveLength(1); r.scheduled[0]!(); await settle(); expect(librarySyncView.value.status).toBe('saved');
  });
  it('keeps pending changes if the page stops during a save', async () => {
    const cache = emptyCache(); enqueue(cache, 'tool', tool.id, tool);
    let finish!: () => void; const wait = new Promise<void>(resolve => { finish = resolve; }); const api = client();
    vi.mocked(api.put).mockImplementation(async () => { await wait; return rec(); }); const r = start(api, cache); await settle(); r.sync.stop(); finish(); await settle();
    expect(readCache(r.storage, 'test').pending).toHaveLength(1); expect(librarySyncView.value.mode).toBe('local');
  });
  it('does not rewrite unchanged records; archives removals and shows quota record ids', async () => {
    const api = client(); vi.mocked(api.list).mockImplementation(async kind => kind === 'tool' ? [rec()] : []); const r = start(api); await settle();
    r.local.set(r.local.value.value); await settle(); expect(api.put).not.toHaveBeenCalled();
    vi.mocked(api.archive).mockRejectedValue(new RecordsError(413)); r.local.set(r.local.value.value.filter(e => e.tool.id !== tool.id)); await settle(); expect(librarySyncView.value.remaining).toEqual([tool.id]);
    const count = vi.mocked(api.archive).mock.calls.length; r.sync.wake(); await settle(); expect(api.archive).toHaveBeenCalledTimes(count);
    r.local.set([{ tool, number: 8, store: null }]); await settle(); expect(api.put).not.toHaveBeenCalled(); expect(librarySyncView.value.status).toBe('quota');
  });
  it('keeps cache-refused writes in memory', async () => {
    const r = start(client(), emptyCache(), null); await settle(); r.local.set([{ tool, number: 8, store: null }]); await settle(); expect(librarySyncView.value.status).toBe('retry');
    expect(r.api.put).not.toHaveBeenCalled(); r.sync.stop(); expect(librarySyncView.value.mode).toBe('local');
  });
  it('renders and invokes every notice action without a machine RPC', async () => {
    const { h } = await import('preact'); const { root, all } = await import('./tree.ts'); const { LibrarySyncNotice } = await import('../src/workspace/cloud/SyncNotice.tsx');
    const r = start(); await settle();
    for (const button of all(root(h(LibrarySyncNotice, null)), e => e.tag === 'button')) await (button.props['onClick'] as () => unknown)();
    await settle();
    librarySyncView.value = { ...librarySyncView.value, status: 'quota', notice: 'Full', remaining: ['x'] };
    for (const button of all(root(h(LibrarySyncNotice, null)), e => e.tag === 'button')) await (button.props['onClick'] as () => unknown)();
    r.sync.stop();
  });
});

it('retains queued account edits and explains a session-expiry fallback without replacing the browser library', async () => {
  const storage = memory(); const local = stored('tools.v2', [{ tool, number: 8, store: null }], (v): v is { tool: typeof tool; number: number; store: null }[] => Array.isArray(v), () => storage); loadStoredLibraries();
  const api = client(); const sync = startLibrarySync({ subject: 'expires', display: '@a', storage, client: api, allowed: () => true, setTimeout: () => 1, clearTimeout: () => {} }); await settle();
  vi.mocked(api.put).mockRejectedValueOnce(new RecordsError(401)); local.set([...SEED_TOOLS.map(e => ({ ...e, store: null })), { tool: { ...tool, name: 'Pending edit' }, number: 8, store: null }]); await settle();
  expect(librarySyncView.value.mode).toBe('local'); expect(librarySyncView.value.notice).toContain('Pending account edits'); expect(readCache(storage, 'expires').pending).toHaveLength(1); expect(local.value.value[0]?.tool.name).toBe('My tool'); sync.stop();
});

it('lists a newer machine by name without making it editable, then retires the name on sign-out', async () => {
  const { machine, record } = await import('./syncFixtures.ts');
  const api = client();
  const future = { ...machine, nextField: true };
  vi.mocked(api.list).mockImplementation(async kind => kind === 'machine' ? [record('machine', future)] : []);
  const r = setup(api);
  await settle();
  expect(librarySyncView.peek().newerMachines).toEqual([{ id: machine.id, name: machine.name }]);
  expect(readCache(r.storage, 'alice').records).toEqual([]);
  expect(api.put).not.toHaveBeenCalled();
  r.sync.stop();
  expect(librarySyncView.peek().newerMachines).toBeUndefined();
});

it('clears the reload notice when the next account head is readable', async () => {
  const { machine, record } = await import('./syncFixtures.ts');
  const api = client();
  const future = { ...machine, nextField: true };
  vi.mocked(api.list).mockImplementation(async kind => kind === 'machine' ? [record('machine', future, 2)] : []);
  const r = setup(api);
  await settle();
  expect(librarySyncView.peek().notice).toContain('Reload this page');
  vi.mocked(api.list).mockImplementation(async kind => kind === 'machine' ? [record('machine', machine, 3)] : []);
  librarySyncActions.refresh();
  await settle();
  expect(readCache(r.storage, 'alice').records).toEqual([record('machine', machine, 3)]);
  expect(librarySyncView.peek().newerMachines).toEqual([]);
  expect(librarySyncView.peek().notice).toBeNull();
  r.sync.stop();
});
