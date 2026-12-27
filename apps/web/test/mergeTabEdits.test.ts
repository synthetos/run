import { expect, it, vi } from 'vitest';
import { recordsClient } from '../src/cloud/recordsClient.ts';
import { readCache, saveCache, cacheKey } from '../src/workspace/cloud/cloudCache.ts';
import { enqueue, visibleRecords } from '../src/workspace/cloud/syncQueue.ts';
import { syncRunner } from '../src/workspace/cloud/syncRunner.ts';
import { memory, rec, tool } from './cloudLibraryFixtures.ts';

function account() {
  let paused = true;
  const records = new Map([[tool.id, rec()]]);
  const client = (legacy: boolean) => recordsClient(async (url, init) => {
    if (init?.method === 'GET') {
      const rows = String(url).includes('/tool?') ? [...records.values()].sort((a, b) => a.id.localeCompare(b.id)) : [];
      return Response.json({ records: rows });
    }
    if (init?.method !== 'PUT') throw Error('Unexpected request');
    // A legacy client sees only the status. Model it with a generic 503 body,
    // because this client now reads the writes_paused code.
    if (paused && !legacy) throw Error('offline');
    if (paused) return Response.json({}, { status: 503 });
    const { parent_rev, content } = JSON.parse(String(init.body));
    const id = String(url).split('/').at(-1)!;
    const current = records.get(id);
    if ((current?.rev ?? null) !== parent_rev) return Response.json({ current }, { status: 409 });
    const record = rec(content, (parent_rev ?? 0) + 1);
    records.set(id, record);
    return Response.json({ record });
  });
  return { client, records, resume: () => { paused = false; } };
}

function tab(server: ReturnType<typeof account>, storage: ReturnType<typeof memory>, legacy = false) {
  const cache = readCache(storage, 'alice');
  const notices: string[] = [];
  const status = vi.fn(), unavailable = vi.fn();
  const timers: (() => void)[] = [];
  const runner = syncRunner({
    cache, client: server.client(legacy), allowed: () => true, status, unavailable,
    hooks: { persist: () => saveCache(storage, 'alice', cache), change: () => {}, notice: text => notices.push(text) },
    setTimeout(fn, ms) { expect(ms).toBe(1000); timers.push(fn); return fn; },
    clearTimeout() {},
  });
  const wait = (check: () => void) => vi.waitFor(check, { interval: 5 });
  return {
    cache, notices, stop: runner.stop,
    async load() {
      runner.wake();
      await wait(() => expect(status).toHaveBeenLastCalledWith('saved'));
    },
    async edit(name: string) {
      status.mockClear();
      enqueue(cache, 'tool', tool.id, { ...tool, name });
      runner.wake();
      await wait(() => legacy ? expect(unavailable).toHaveBeenCalledWith(503) : expect(status).toHaveBeenCalledWith('retry'));
      expect(readCache(storage, 'alice').pending.find(p => p.id === tool.id)).toMatchObject({ parent: 1, content: { name } });
    },
    async retry() {
      expect(timers).toHaveLength(1);
      timers.shift()!();
      await wait(() => expect(status).toHaveBeenLastCalledWith('saved'));
      expect(cache.pending).toHaveLength(0);
    },
  };
}

it.each([true, false])('two open tabs preserve both edits on resume (A retries first: %s)', async firstA => {
  const server = account(), storage = memory();
  const a = tab(server, storage), b = tab(server, storage);
  await a.load(); await b.load();
  await a.edit('Edit A'); await b.edit('Edit B');
  expect(server.records.get(tool.id)).toEqual(rec());
  const [winner, other] = firstA ? [a, b] : [b, a];
  server.resume();
  await winner.retry(); await other.retry();
  expect(server.records.size).toBe(2);
  expect(server.records.get(tool.id)).toMatchObject({ rev: 2, content: { name: 'Edit B' } });
  const copy = [...server.records.values()].find(r => r.id !== tool.id)!;
  expect(copy).toMatchObject({ rev: 1, content: { name: 'Edit A (from this browser)' } });
  expect(visibleRecords(other.cache).map(r => r.content)).toContainEqual(copy.content);
  expect(readCache(storage, 'alice').pending).toHaveLength(0);
});

it('a generic 503 leaves a pending edit that reloads into a visible conflict after another profile saves', async () => {
  const server = account(), storage = memory();
  const old = tab(server, storage, true), current = tab(server, memory());
  await old.load(); await current.load();
  await old.edit('Legacy'); old.stop();
  await current.edit('New'); server.resume(); await current.retry();
  const reload = tab(server, storage, true);
  await reload.load();
  expect(reload.notices.at(-1)).toContain('Compare the two');
  expect(visibleRecords(reload.cache).map(r => r.content)).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'New' }), expect.objectContaining({ name: 'Legacy (from this browser)' }),
  ]));
  expect(readCache(storage, 'alice').pending).toHaveLength(0);
});

it.each([false, true])('both edits survive closing paused tabs in one profile (legacy A: %s)', async legacy => {
  const server = account(), storage = memory();
  const a = tab(server, storage, legacy), b = tab(server, storage);
  await a.load(); await b.load();
  await a.edit('Edit A'); await b.edit('Edit B');
  a.stop(); b.stop(); server.resume();
  const reload = tab(server, storage);
  await reload.load();
  const names = [...server.records.values()].map(r => (r.content as typeof tool).name);
  expect(names).toContain('Edit B');
  expect(names).toContain('Edit A (from this browser)');
});

it('keeps independent edits and does not resurrect a consumed token from a stale tab', () => {
  const storage = memory(), a = readCache(storage, 'alice'), b = readCache(storage, 'alice');
  enqueue(a, 'tool', tool.id, tool);
  saveCache(storage, 'alice', a);
  enqueue(b, 'tool', 'second', { ...tool, id: 'second' });
  saveCache(storage, 'alice', b);
  expect(readCache(storage, 'alice').pending).toHaveLength(2);
  b.pending = b.pending.filter(p => p.id !== tool.id);
  saveCache(storage, 'alice', b);
  saveCache(storage, 'alice', a);
  expect(readCache(storage, 'alice').pending.map(p => p.id)).toEqual(['second']);
});

it('updates on a storage event for this account only and detaches on stop', async () => {
  const { startLibrarySync } = await import('../src/workspace/cloud/librarySync.ts');
  const { stored } = await import('../src/workspace/storage.ts');
  const storage = memory(), events = new EventTarget();
  vi.stubGlobal('window', events);
  const binding = stored('tools.v2', [], (v): v is { tool: typeof tool }[] => Array.isArray(v), () => storage);
  const sync = startLibrarySync({ subject: 'alice', display: 'Alice', storage, client: account().client(false),
    allowed: () => false, setTimeout: () => 0, clearTimeout: () => {} });
  const fire = (subject: string) => events.dispatchEvent(Object.assign(new Event('storage'), { key: cacheKey(subject) }));
  try {
    const a = readCache(storage, 'alice');
    enqueue(a, 'tool', tool.id, tool);
    saveCache(storage, 'alice', a);
    fire('bob');
    expect(binding.value.value.some(e => e.tool.id === tool.id)).toBe(false);
    fire('alice');
    expect(binding.value.value.some(e => e.tool.id === tool.id)).toBe(true);
    sync.stop();
    fire('alice');
    expect(binding.value.value.some(e => e.tool.id === tool.id)).toBe(false);
  } finally { sync.stop(); vi.unstubAllGlobals(); }
});

it('preserves an incoming edit even after the storage event and coalesces this tab’s own typing', async () => {
  const { watchCache } = await import('../src/workspace/cloud/cloudCache.ts');
  const storage = memory(), events = new EventTarget();
  vi.stubGlobal('window', events);
  const a = readCache(storage, 'alice'), b = readCache(storage, 'alice');
  const stop = watchCache(storage, 'alice', b, () => {});
  try {
    enqueue(a, 'tool', tool.id, { ...tool, name: 'First' });
    saveCache(storage, 'alice', a);
    events.dispatchEvent(Object.assign(new Event('storage'), { key: cacheKey('alice') }));
    expect(b.pending).toEqual(a.pending);
    for (const name of ['Sec', 'Second']) {
      enqueue(b, 'tool', tool.id, { ...tool, name });
      expect(saveCache(storage, 'alice', b)).toBe(true);
    }
    const saved = readCache(storage, 'alice');
    expect(saved.pending.map(p => (p.content as typeof tool).name).sort()).toEqual(['First (from this browser)', 'Second']);
    expect(saved.pending.find(p => p.id === tool.id)?.content).toMatchObject({ name: 'Second' });
  } finally { stop(); vi.unstubAllGlobals(); }
});

it('both runners can drain the same merged queue concurrently without additional copies', async () => {
  const server = account(), storage = memory();
  const a = tab(server, storage), b = tab(server, storage);
  await a.load(); await b.load();
  await a.edit('Edit A'); await b.edit('Edit B');
  server.resume();
  await Promise.all([a.retry(), b.retry()]);
  expect([...server.records.values()].map(r => (r.content as typeof tool).name).sort()).toEqual([
    'Edit A (from this browser)', 'Edit B',
  ]);
  expect(readCache(storage, 'alice').pending).toEqual([]);
});
