import { expect, it, vi } from 'vitest';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { resolveConflict } from '../src/workspace/cloud/queueConflict.ts';
import { connectBindings, showBindings } from '../src/workspace/cloud/syncBindings.ts';
import type { StoredBinding } from '../src/workspace/storage.ts';
import { rec, tool } from './cloudLibraryFixtures.ts';

const sent = { token: 'sent', kind: 'tool' as const, id: tool.id, parent: 1, content: tool };
const newer = { ...sent, token: 'newer', content: { ...tool, name: 'Local revision' } };

it('rebases an edit made in flight when the account already saved the original request', async () => {
  const cache = emptyCache();
  cache.pending.push(newer);
  const current = rec(tool, 2);
  expect(await resolveConflict(cache, sent, current)).toBe(false);
  expect(cache.pending).toEqual([{ ...newer, parent: 2 }]);
  expect(cache.records).toEqual([current]);
});

it('preserves the latest local edit under a stable copy id and redirects only its own import mapping', async () => {
  const current = rec({ ...tool, name: 'Account revision' }, 3);
  async function replay() {
    const cache = emptyCache();
    cache.imports = { mine: tool.id, other: 'other' };
    cache.pending.push(newer);
    expect(await resolveConflict(cache, sent, current)).toBe(true);
    expect(cache.records).toEqual([current]);
    expect(cache.pending).toHaveLength(1);
    const copy = cache.pending[0]!;
    expect(copy.id).not.toBe(tool.id);
    expect(copy).toMatchObject({ parent: null, content: { id: copy.id, name: 'Local revision (from this browser)' } });
    expect(cache.imports).toEqual({ mine: copy.id, other: 'other' });
    return copy.id;
  }
  expect(await replay()).toBe(await replay());
});

const local = {
  id: 'machine.local', name: 'Garage router', templateId: 'custom', drive: 'any',
  travel: { x: 100, y: 100, z: 50 }, spindle: '', createdAt: '2026-11-16T12:00:00Z',
};

function fixture() {
  const connect = vi.fn<StoredBinding['connect']>();
  const binding = { name: 'machines', local: () => [local], keepLocal: vi.fn(() => true), show: vi.fn(), connect, disconnect: vi.fn() };
  const hooks = { persist: vi.fn(() => true), change: vi.fn(), notice: vi.fn() };
  const cache = emptyCache();
  connectBindings([binding], cache, hooks);
  return { binding, cache, hooks, save: connect.mock.calls[0]![0] };
}

it('shows both libraries while keeping edits to browser-only machines out of uploads', () => {
  const { cache, binding, save, hooks } = fixture();
  const account = { ...local, id: 'machine.account', name: 'Shared router' };
  cache.records.push({ ...rec(), kind: 'machine', id: account.id, content: account });
  showBindings([binding], cache);
  expect(binding.show).toHaveBeenCalledWith([local, account]);
  const edited = { ...local, name: 'Local router' };
  const changed = { ...account, name: 'Workshop router' };
  expect(save([edited, changed], [local, account])).toBe(true);
  expect(binding.keepLocal).toHaveBeenCalledWith([edited]);
  expect(cache.pending).toMatchObject([{ id: account.id, content: changed, parent: 1 }]);
  expect(hooks.change).toHaveBeenCalledOnce();
});

it('keeps an invalid machine local, gives feedback and reports a failed persistence attempt', () => {
  const { cache, binding, save, hooks } = fixture();
  hooks.persist.mockReturnValue(false);
  const invalid = { ...local, id: 'machine.new', travel: {} };
  expect(save([local, invalid], [local])).toBe(false);
  expect(binding.keepLocal).toHaveBeenCalledWith([local, invalid]);
  expect(hooks.notice).toHaveBeenCalledWith(expect.stringContaining(local.name));
  expect(cache.pending).toEqual([]);
});
