import { newerMachines, onDroppedEdit } from '../src/workspace/cloud/opaqueMachines.ts';
import { connectSetup, setupView } from '../src/workspace/cloud/setupSync.ts';
import { wizardOpen } from '../src/wizard/wizardState.ts';
import { EMPTY_SETUP_RECORD } from '@synthetos/library';
import { api, project, record } from './syncFixtures.ts';
import { refusal } from '../src/workspace/cloud/recordReaders.ts';
import { expect, it, vi } from 'vitest';
import { cacheKey, emptyCache, readCache, saveCache, watchCache } from '../src/workspace/cloud/cloudCache.ts';
import { drainQueue, enqueue } from '../src/workspace/cloud/syncQueue.ts';
import { memory, rec, tool } from './cloudLibraryFixtures.ts';

const profile = { id: 'machine.one', name: 'Router', templateId: 'custom', drive: 'any', travel: { x: 300, y: 300, z: 80 },
  spindle: '', createdAt: '2026-12-30T00:00:00.000Z' };
const later = { ...profile, axisDialect: 'future', axes: { q: { travelPerRev: 40 } } };
const subject = 'acct';
const key = cacheKey(subject);
const futureRow = { ...rec(), kind: 'machine', id: profile.id, content: later };
const queued = { kind: 'machine', id: profile.id, content: { ...later, name: 'Offline' }, parent: 1, token: 'unsynced' };
const disk = { ...emptyCache(), records: [rec(), futureRow], pending: [queued], imports: { key: profile.id } };

it.each([true, false])('preserves a newer profile and its pending change when the older page saves (opened first %s)', async first => {
  const storage = memory();
  storage.setItem(key, JSON.stringify(first ? { ...disk, records: [rec(), { ...futureRow, content: profile }], pending: [] } : disk));
  const cache = readCache(storage, subject);
  expect(cache.records.map(r => r.id)).toContain(tool.id);
  if (first) storage.setItem(key, JSON.stringify(disk));
  enqueue(cache, 'tool', tool.id, { ...tool, name: 'Sharpened' });
  expect(await saveCache(storage, subject, cache)).toBe(true);
  expect(cache.pending.map(row => row.id)).toEqual([tool.id]);
  expect(cache.records.map(row => row.id)).toEqual([tool.id]);
  expect(await saveCache(storage, subject, cache)).toBe(true);
  const raw = JSON.parse(storage.getItem(key)!);
  expect(raw.records).toContainEqual(futureRow);
  expect(raw.pending).toContainEqual(queued);
  expect(raw.imports).toEqual(disk.imports);
  expect(readCache(storage, subject).pending[0]?.content).toMatchObject({ name: 'Sharpened' });
});

it.each([false, true])('copies a stale edit, then saves an unrelated tool (storage event %s)', async event => {
  const storage = memory(), events = new EventTarget();
  vi.stubGlobal('window', events);
  storage.setItem(key, JSON.stringify({ ...emptyCache(), records: [record('machine', profile)] }));
  const cache = readCache(storage, subject);
  const changed = vi.fn();
  const stop = watchCache(storage, subject, cache, changed);
  try {
    enqueue(cache, 'machine', profile.id, { ...profile, name: 'Draft' });
    storage.setItem(key, JSON.stringify(disk));
    if (event) {
      events.dispatchEvent(Object.assign(new Event('storage'), { key }));
      expect(changed).toHaveBeenCalledOnce();
      expect(cache.records.some(r => r.id === profile.id)).toBe(false);
    }
    expect(await saveCache(storage, subject, cache)).toBe(true);
    enqueue(cache, 'tool', tool.id, { ...tool, name: 'Sharpened' });
    expect(await saveCache(storage, subject, cache)).toBe(true);
    const saved = readCache(storage, subject);
    expect(saved.pending).toHaveLength(2);
    const copy = saved.pending.find(p => p.kind === 'machine');
    expect(copy).toMatchObject({ parent: null, content: { name: 'Draft (from this browser)' } });
    expect(copy?.id).not.toBe(profile.id);
    expect(saved.pending.find(p => p.kind === 'tool')?.content).toMatchObject({ name: 'Sharpened' });
    const raw = JSON.parse(storage.getItem(key)!);
    expect(raw.records).toContainEqual(futureRow);
    expect(raw.pending).toContainEqual(queued);
    const client = api();
    const status = await drainQueue(saved, client, () => true, new AbortController().signal,
      { persist: () => saveCache(storage, subject, saved), change: vi.fn(), notice: vi.fn() });
    expect(status).toBe('saved');
    expect(vi.mocked(client.put).mock.calls.map(call => call[1]).sort()).toEqual([copy?.id, tool.id].sort());
    expect(JSON.parse(storage.getItem(key)!).pending).toEqual([queued]);
  } finally { stop(); vi.unstubAllGlobals(); }
});

it('uses the reload line on unknown profile fields', () => {
  expect(refusal('machine', later)).toBe('Made with a newer version of Run. Reload this page.');
});

it.each([record('project', project()), rec(), record('setup', EMPTY_SETUP_RECORD)])('preserves unknown fields in a $kind', row => {
  const storage = memory();
  const future = { ...row, content: { ...row.content as object, future: 'opaque' } };
  storage.setItem(key, JSON.stringify({ ...emptyCache(), records: [record('machine', profile), future] }));
  const cache = readCache(storage, subject);
  expect(cache.records.map(r => r.id)).toEqual([profile.id]);
  expect(saveCache(storage, subject, cache)).toBe(true);
  expect(JSON.parse(storage.getItem(key)!).records).toContainEqual(future);
});

it('a readable account revision displaces a hidden older machine on disk too', async () => {
  const storage = memory();
  storage.setItem(key, JSON.stringify({ ...emptyCache(), records: [{ ...futureRow, rev: 2 }] }));
  const cache = readCache(storage, subject);
  expect(newerMachines(cache)).toHaveLength(1);
  const latest = { ...record('machine', profile), rev: 3 };
  cache.records.push(latest);
  expect(await saveCache(storage, subject, cache)).toBe(true);
  expect(newerMachines(cache)).toEqual([]);
  expect(readCache(storage, subject).records).toEqual([latest]);
});

it('a malformed machine is preserved without calling it a newer version', async () => {
  const storage = memory();
  const row = { ...futureRow, content: { ...profile, travel: null } };
  storage.setItem(key, JSON.stringify({ ...emptyCache(), records: [row, rec()] }));
  const cache = readCache(storage, subject);
  expect(newerMachines(cache)).toEqual([]);
  expect(cache.records).toEqual([rec()]);
  expect(await saveCache(storage, subject, cache)).toBe(true);
  expect(JSON.parse(storage.getItem(key)!).records).toContainEqual(row);
});

it.each([futureRow, { ...record('setup', EMPTY_SETUP_RECORD), content: { ...EMPTY_SETUP_RECORD, future: true } }])('a hidden $kind does not restart the wizard', row => {
  const storage = memory();
  storage.setItem(key, JSON.stringify({ ...emptyCache(), records: [row] }));
  const setup = connectSetup(readCache(storage, subject), { change: vi.fn(), persist: () => true });
  try {
    setup.refreshed();
    expect(wizardOpen('open', setupView.value)).toBe(false);
  } finally { setup.stop(); }
});

it.each(['setup','machine'] as const)('notifies once for a stale %s edit that cannot be copied', async kind => {
  const storage = memory();
  const content = kind === 'machine' ? profile : EMPTY_SETUP_RECORD;
  const row = record(kind, content);
  storage.setItem(key, JSON.stringify({ ...emptyCache(), records: [row] }));
  const cache = readCache(storage, subject);
  const notice = vi.fn();
  onDroppedEdit(cache, notice);
  enqueue(cache, kind, content.id, kind === 'machine' ? null : { ...EMPTY_SETUP_RECORD, step: 2 });
  storage.setItem(key, JSON.stringify({ ...emptyCache(), records: [{ ...row, rev: 2, content: { ...content, future: true } }] }));
  expect(await saveCache(storage, subject, cache)).toBe(true);
  expect(await saveCache(storage, subject, cache)).toBe(true);
  expect(notice).toHaveBeenCalledOnce();
  expect(notice).toHaveBeenCalledWith(kind === 'machine' ? 'This machine changed elsewhere. It was not deleted.' : 'The account version was kept.');
  expect(cache.pending).toEqual([]);
});
