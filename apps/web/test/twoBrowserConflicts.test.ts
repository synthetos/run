import { expect, it, vi } from 'vitest';
import { RecordsError } from '../src/cloud/recordsClient.ts';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { fromRecords, toRecords } from '../src/workspace/cloud/libraryRecords.ts';
import { drainQueue, enqueue, visibleRecords } from '../src/workspace/cloud/syncQueue.ts';
import { personalTools } from '../src/workspace/libraryBackup.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { tool } from './cloudLibraryFixtures.ts';
import { api, project, record } from './syncFixtures.ts';

function fixture() {
  const cache = emptyCache(), client = api(), notice = vi.fn();
  const drain = () => drainQueue(cache, client, () => true, new AbortController().signal, { persist: () => true, change: vi.fn(), notice });
  return { cache, client, notice, drain };
}

it('reserves original and starter numbers before allocating a conflicting tool copy', async () => {
  const { cache, client, drain } = fixture();
  const original = { ...tool, firmwareSlot: { t: 7, lengthOffset: 1.25 } };
  cache.records.push(record('tool', original));
  enqueue(cache, 'tool', tool.id, { ...original, name: 'Bravo' });
  const winner = { ...original, name: 'Alpha' };
  vi.mocked(client.put).mockRejectedValueOnce(new RecordsError(409, record('tool', winner, 2)));
  expect(await drain()).toBe('saved');
  const entries = fromRecords('tools.v2', visibleRecords(cache)) as typeof SEED_TOOLS;
  expect(personalTools(entries).map(e => [e.tool.name, e.number])).toEqual([['Alpha', 7], ['Bravo (from this browser)', 8]]);
  expect(toRecords('tools.v2', entries)).toHaveLength(2);
  expect(entries.find(e => e.number === 8)?.tool.firmwareSlot).toEqual({ t: 8, lengthOffset: 1.25 });
});

it('explains a rejected stale deletion without claiming a copy exists', async () => {
  const { cache, client, notice, drain } = fixture();
  const renamed = { ...project(), name: 'Newer' };
  const newer = record('project', renamed, 2);
  cache.records.push(record('project', project()));
  enqueue(cache, 'project', project().id, null);
  vi.mocked(client.archive).mockRejectedValueOnce(new RecordsError(409, newer));
  expect(await drain()).toBe('saved');
  expect(cache.records).toEqual([newer]);
  expect(notice).toHaveBeenCalledWith('This project changed elsewhere. It was not deleted.');
});

it('explains that only the edit copy remains after the original was deleted elsewhere', async () => {
  const { cache, client, notice, drain } = fixture();
  cache.records.push(record('project', project()));
  enqueue(cache, 'project', project().id, { ...project(), name: 'Bravo' });
  vi.mocked(client.put).mockRejectedValueOnce(new RecordsError(409, { ...record('project', project(), 2), archivedAt: 1 }));
  expect(await drain()).toBe('saved');
  expect(visibleRecords(cache)).toMatchObject([{ content: { name: 'Bravo (from this browser)' } }]);
  expect(notice).toHaveBeenCalledWith('The original project was deleted elsewhere. Your edit is a copy marked “(from this browser)”.');
});
