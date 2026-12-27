import { afterEach, expect, it, vi } from 'vitest';
import { BUILTIN_MATERIALS, forkRecord } from '@synthetos/library';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { stored } from '../src/workspace/storage.ts';
import { browserWork } from '../src/workspace/cloud/browserWork.ts';
import { librarySavedLine } from '../src/workspace/cloud/SyncNotice.tsx';
import { librarySyncView, startLibrarySync } from '../src/workspace/cloud/librarySync.ts';
import { api, machine, memory, record } from './syncFixtures.ts';
import { root } from './tree.ts';

const seed = SEED_TOOLS[0]!;
const tool = { ...seed.tool, id: 'mine.tool', name: 'Browser cutter' };
const material = { ...BUILTIN_MATERIALS[0]!, id: 'mine.stock', name: 'Browser stock' };
let stop: (() => void) | undefined;
afterEach(() => { stop?.(); vi.unstubAllGlobals(); });

function start(name: string, value: unknown[], collision: boolean) {
  vi.stubGlobal('location', { hostname: 'localhost' });
  const storage = memory();
  for (const key of ['tools.v2', 'materials.own.v1', 'materials.v2', 'machines']) {
    stored(key, key === name ? value : [], (v): v is unknown[] => Array.isArray(v), () => storage);
  }
  const client = api();
  const records = [record('tool', tool), record('material', material), record('machine', machine)];
  vi.mocked(client.list).mockImplementation(async kind => collision ? records.filter(r => r.kind === kind) : []);
  stop = startLibrarySync({ subject: 'alice', display: 'Alice', storage, client, allowed: () => true,
    setTimeout: vi.fn(), clearTimeout: vi.fn() }).stop;
  return client;
}

it.each([
  ['tools.v2', [{ ...seed, tool }], false, tool.name],
  ['tools.v2', [{ ...seed, tool }], true, tool.name],
  ['materials.own.v1', [material], true, material.name],
  ['machines', [machine], true, machine.name],
] as const)('opens browser work with just %s, collision %s %s', async (key, items, collision, name) => {
  const client = start(key, [...items], collision);
  await vi.waitFor(() => expect(client.list).toHaveBeenCalledTimes(5));
  expect(librarySyncView.value.browserOnly).toBe(true);
  const link = root(librarySavedLine(true));
  expect(link.tag).toBe('button');
  await (link.props['onClick'] as () => Promise<void>)();
  expect(browserWork.value?.rows).toMatchObject([{ name, hidden: collision }]);
  expect(client.put).not.toHaveBeenCalled();
});

it('offers local material forks and removes the shortcut once the only item is copied', async () => {
  const fork = forkRecord('material', BUILTIN_MATERIALS[0]!, 'mine.fork');
  if (!fork.ok) throw new Error('Missing fork');
  const client = start('materials.v2', [fork.value], false);
  await vi.waitFor(() => expect(client.list).toHaveBeenCalledTimes(5));
  expect(librarySyncView.value.browserOnly).toBe(true);
  await (root(librarySavedLine(true)).props['onClick'] as () => Promise<void>)();
  const view = browserWork.value!;
  await view.copy(view.rows);
  await vi.waitFor(() => expect(librarySyncView.value.browserOnly).toBe(false));
  expect(client.put).toHaveBeenCalledOnce();
});

it('does not offer untouched seed tools', async () => {
  const client = start('tools.v2', [...SEED_TOOLS], false);
  await vi.waitFor(() => expect(client.list).toHaveBeenCalledTimes(5));
  expect(librarySyncView.value.browserOnly).toBe(false);
});
