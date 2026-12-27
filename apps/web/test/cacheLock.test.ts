import { afterEach, expect, it, vi } from 'vitest';
import { cacheKey, readCache, saveCache } from '../src/workspace/cloud/cloudCache.ts';
import { drainQueue, enqueue } from '../src/workspace/cloud/syncQueue.ts';
import { client, memory, tool } from './cloudLibraryFixtures.ts';

afterEach(() => vi.unstubAllGlobals());

function heldLock() {
  const requests: string[] = [];
  let release!: () => void;
  let tail = new Promise<void>(resolve => { release = resolve; });
  let inside = false;
  const request = (key: string, run: () => boolean) => {
    requests.push(key);
    const result = tail.then(() => {
      inside = true;
      try { return run(); } finally { inside = false; }
    });
    tail = result.then(() => {});
    return result;
  };
  vi.stubGlobal('window', { navigator: { locks: { request } } });
  return { requests, release, inside: () => inside };
}

it('serializes two stale writers, reading and writing only after the subject lock is granted', async () => {
  const lock = heldLock(), storage = memory();
  const a = readCache(storage, 'alice'), b = readCache(storage, 'alice');
  const calls: boolean[] = [];
  const guarded = {
    getItem(key: string) { calls.push(lock.inside()); return storage.getItem(key); },
    setItem(key: string, value: string) { calls.push(lock.inside()); storage.setItem(key, value); },
  };
  enqueue(a, 'tool', tool.id, { ...tool, name: 'First' });
  const first = saveCache(guarded, 'alice', a);
  enqueue(b, 'tool', tool.id, { ...tool, name: 'Second' });
  const second = saveCache(guarded, 'alice', b);
  expect(lock.requests).toEqual([cacheKey('alice'), cacheKey('alice')]);
  expect(calls).toEqual([]);
  lock.release();
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect(calls).toEqual([true, true, true, true]);
  const saved = readCache(storage, 'alice');
  expect(saved.pending.find(p => p.id === tool.id)?.content).toMatchObject({ name: 'Second' });
  expect(saved.pending.find(p => p.id !== tool.id)?.content).toMatchObject({ name: 'First (from this browser)' });
});

it('waits for persistence before sending and honors cancellation while waiting', async () => {
  const lock = heldLock(), storage = memory(), cache = readCache(storage, 'alice');
  const api = client(), controller = new AbortController();
  enqueue(cache, 'tool', tool.id, tool);
  const result = drainQueue(cache, api, () => true, controller.signal, {
    persist: () => saveCache(storage, 'alice', cache), change: vi.fn(), notice: vi.fn(),
  });
  controller.abort();
  lock.release();
  expect(await result).toBe('saving');
  expect(api.put).not.toHaveBeenCalled();
  expect(readCache(storage, 'alice').pending).toHaveLength(1);
});

it('refuses a rejected lock request without an unlocked write', async () => {
  vi.stubGlobal('window', { navigator: { locks: { request: async () => { throw Error('denied'); } } } });
  const storage = memory();
  expect(await saveCache(storage, 'alice', readCache(storage, 'alice'))).toBe(false);
  expect(storage.getItem(cacheKey('alice'))).toBeNull();
});

it('retains synchronous persistence when Web Locks is unavailable', () => {
  vi.stubGlobal('window', { navigator: {} });
  const storage = memory();
  expect(saveCache(storage, 'alice', readCache(storage, 'alice'))).toBe(true);
});
