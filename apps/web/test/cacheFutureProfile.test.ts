import { expect, it } from 'vitest';
import { cacheKey, emptyCache, readCache, saveCache } from '../src/workspace/cloud/cloudCache.ts';
import { enqueue } from '../src/workspace/cloud/syncQueue.ts';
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

it('refuses a stale same-profile edit without overwriting newer data', async () => {
  const storage = memory();
  const cache = readCache(storage, subject);
  enqueue(cache, 'machine', profile.id, profile);
  storage.setItem(key, JSON.stringify(disk));
  expect(await saveCache(storage, subject, cache)).toBe(false);
  expect(storage.getItem(key)).toBe(JSON.stringify(disk));
});
