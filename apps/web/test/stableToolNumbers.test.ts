import { expect, it } from 'vitest';
import { emptyCache, readCache, saveCache, type CloudCache } from '../src/workspace/cloud/cloudCache.ts';
import { fromRecords } from '../src/workspace/cloud/libraryRecords.ts';
import { resolveConflict } from '../src/workspace/cloud/queueConflict.ts';
import { enqueue, visibleRecords } from '../src/workspace/cloud/syncQueue.ts';
import { exportLibrary, previewLibrary } from '../src/workspace/libraryBackup.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { memory, rec, tool } from './cloudLibraryFixtures.ts';

const at = (id: string, t: number) => ({ ...tool, id, firmwareSlot: { t, lengthOffset: 0.5 } });
const source = at('mine.original', 7);
function fixture() {
  const cache = emptyCache();
  cache.records.push(rec(source), rec(at('copy-z', 8)), rec(at('reserved', 10)));
  return cache;
}
const entries = (cache: CloudCache) => fromRecords('tools.v2', visibleRecords(cache)) as typeof SEED_TOOLS;
function preserved(list: typeof SEED_TOOLS) {
  for (const entry of entries(fixture())) expect(list.find(e => e.tool.id === entry.tool.id)?.number).toBe(entry.number);
  expect(new Set(list.map(e => e.number)).size).toBe(list.length);
}
it('allocates the gap on the wire before syncing a conflict of an existing copy', async () => {
  const cache = fixture();
  const original = at('copy-z', 8);
  enqueue(cache, 'tool', original.id, { ...original, name: 'Other' });
  await resolveConflict(cache, cache.pending[0]!, rec(original, 2));
  preserved(entries(cache));
  expect(cache.pending[0]?.content).toMatchObject({ firmwareSlot: { t: 9, lengthOffset: 0.5 } });
});

it('preserves every prior number across two tab writes, merge and reload', async () => {
  const storage = memory();
  await saveCache(storage, 'u', fixture());
  const a = readCache(storage, 'u'), b = readCache(storage, 'u');
  enqueue(a, 'tool', source.id, { ...source, name: 'A' });
  enqueue(b, 'tool', source.id, { ...source, name: 'B' });
  await saveCache(storage, 'u', a);
  await saveCache(storage, 'u', b);
  const merged = readCache(storage, 'u');
  preserved(entries(merged));
  expect(merged.pending.find(p => p.id !== source.id)?.content).toMatchObject({ firmwareSlot: { t: 9 } });
});

it('keeps starter slots when a legacy copy requests T1', () => {
  const cache = fixture();
  cache.records.push(rec(at('copy-a', 1)));
  preserved(entries(cache));
});

it('keeps every original number through backup import and repeated import', () => {
  const current = { tools: entries(fixture()), materials: [], machines: [], forks: [] };
  const json = exportLibrary({ ...current, tools: [{ number: 7, tool: { ...source, name: 'Imported' }, store: null }] });
  const next = previewLibrary(json, current).next;
  preserved(next.tools);
  expect(next.tools.at(-1)?.number).toBe(9);
  expect(previewLibrary(json, next).next.tools).toEqual(next.tools);
});

it('keeps the stored order on acknowledgement, conflict and cache reload', async () => {
  const { accept } = await import('../src/workspace/cloud/queueWrites.ts');
  for (const conflict of [false, true]) {
    const cache = fixture();
    const ids = cache.records.map(row => row.id);
    enqueue(cache, 'tool', source.id, { ...source, notes: 'New notes' });
    const saved = rec({ ...source, notes: conflict ? 'Other' : 'New notes' }, 2);
    if (conflict) await resolveConflict(cache, cache.pending[0]!, saved);
    else accept(cache, cache.pending[0]!, saved);
    expect(cache.records.map(row => row.id)).toEqual(ids);
    const storage = memory();
    await saveCache(storage, 'u', cache);
    expect(readCache(storage, 'u').records.map(row => row.id)).toEqual(ids);
  }
});
