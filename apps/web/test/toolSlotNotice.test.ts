import { expect, it, vi } from 'vitest';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { connectBindings, showBindings } from '../src/workspace/cloud/syncBindings.ts';
import { enqueue } from '../src/workspace/cloud/syncQueue.ts';
import type { SeedTool } from '../src/workspace/librarySeed.ts';
import type { StoredBinding } from '../src/workspace/storage.ts';
import { rec, tool } from './cloudLibraryFixtures.ts';

function fixture() {
  const cache = emptyCache();
  const slot = { t: 7, lengthOffset: 1.5 };
  const earlier = { ...tool, id: 'z.original', name: 'First', firmwareSlot: slot };
  const later = { ...tool, id: 'a.other', name: 'Second', firmwareSlot: slot };
  cache.records = [{ ...rec(later), createdAt: 200 }, { ...rec(earlier, 4), createdAt: 100 }];
  const connect = vi.fn<StoredBinding['connect']>();
  let rows: readonly SeedTool[] = [];
  const binding = { name: 'tools.v2', local: () => [], keepLocal: () => true, connect, disconnect: vi.fn(), show: (value: unknown) => { rows = value as SeedTool[]; } };
  connectBindings([binding], cache, { persist: () => true, change: vi.fn(), notice: vi.fn() });
  const show = () => showBindings([binding], cache);
  return { cache, show, earlier, later, rows: () => rows, save: connect.mock.calls[0]![0] };
}

it('gives the oldest tool priority even with a newer revision and a pending edit, and names the reassignment', () => {
  const f = fixture();
  enqueue(f.cache, 'tool', f.earlier.id, { ...f.earlier, notes: 'pending' });
  expect(f.show()).toEqual(['Second now uses T8 in this browser. T7 was already taken.']);
  expect(f.rows().find(e => e.tool.id === f.earlier.id)?.number).toBe(7);
  expect(f.rows().find(e => e.tool.id === f.later.id)?.number).toBe(8);
});

it('keeps the account slot intact on read and never uploads a display correction on another edit', () => {
  const f = fixture();
  f.show();
  expect(f.cache.pending).toEqual([]);
  const before = f.rows();
  expect(before.find(e => e.tool.id === f.later.id)?.tool.firmwareSlot?.t).toBe(7);
  f.save(before.map(e => e.tool.id === f.earlier.id ? { ...e, tool: { ...e.tool, name: 'Edited' } } : e), before);
  expect(f.cache.pending.map(p => p.id)).toEqual([f.earlier.id]);
  expect(f.cache.records[0]?.content).toEqual(f.later);
});

it('does not commit a displayed reassignment with a notes edit to that same tool', () => {
  const f = fixture();
  f.show();
  const before = f.rows();
  f.save(before.map(e => e.tool.id === f.later.id ? { ...e, tool: { ...e.tool, notes: 'New notes' } } : e), before);
  expect(f.cache.pending[0]?.content).toMatchObject({ notes: 'New notes', firmwareSlot: f.later.firmwareSlot });
});

it('does sync a number the user deliberately changes', () => {
  const f = fixture();
  f.show();
  const before = f.rows();
  f.save(before.map(e => e.tool.id === f.later.id ? { ...e, number: 12 } : e), before);
  expect(f.cache.pending[0]?.content).toMatchObject({ firmwareSlot: { t: 12, lengthOffset: 1.5 } });
});

it('shows the changed tool and both numbers even without another sync notice', async () => {
  const { h } = await import('preact');
  const { renderToString } = await import('preact-render-to-string');
  const { librarySyncView } = await import('../src/workspace/cloud/librarySync.ts');
  const { LibrarySyncNotice } = await import('../src/workspace/cloud/SyncNotice.tsx');
  const before = librarySyncView.peek();
  try {
    librarySyncView.value = { ...before, mode: 'account', toolNotices: fixture().show() };
    expect(renderToString(h(LibrarySyncNotice, null))).toContain('Second now uses T8 in this browser. T7 was already taken.');
  } finally { librarySyncView.value = before; }
});

it('keeps equal-time tool assignments stable through acknowledgement and reload', async () => {
  const { accept } = await import('../src/workspace/cloud/queueWrites.ts');
  const f = fixture();
  f.cache.records = f.cache.records.map(row => ({ ...row, createdAt: 100 }));
  const assigned = () => {
    f.show();
    return f.rows().find(e => e.number === 7)?.tool.id;
  };
  const first = assigned();
  expect(first).toBe(f.later.id); // The order returned by the account list.
  const edited = { ...f.later, notes: 'New notes' };
  enqueue(f.cache, 'tool', edited.id, edited);
  accept(f.cache, f.cache.pending[0]!, { ...rec(edited, 2), createdAt: 100 });
  expect(assigned()).toBe(first);
  f.cache.records.reverse();
  expect(assigned()).toBe(first);
});

it('keeps an overflow conflict in the account queue, outside the numbered table, with a warning', async () => {
  const { resolveConflict } = await import('../src/workspace/cloud/queueConflict.ts');
  const f = fixture();
  f.cache.records = Array.from({ length: 999 }, (_, i) => rec({
    ...f.earlier, id: 'tool.' + (i + 1), firmwareSlot: { t: i + 1, lengthOffset: 0 },
  }));
  enqueue(f.cache, 'tool', 'tool.7', { ...f.earlier, id: 'tool.7', name: 'My edit' });
  await resolveConflict(f.cache, f.cache.pending[0]!, f.cache.records[6]!);
  const notices = f.show();
  expect(f.rows()).toHaveLength(999);
  expect(Math.max(...f.rows().map(e => e.number))).toBe(999);
  expect(notices).toEqual(['My edit (from this browser) — No free tool number (T1–T999). Free one to use this tool.']);
  expect(f.cache.pending[0]?.content).toMatchObject({ name: 'My edit (from this browser)' });
  const pending = f.cache.pending[0]!;
  expect(pending.content).not.toHaveProperty('firmwareSlot');
  const { accept } = await import('../src/workspace/cloud/queueWrites.ts');
  accept(f.cache, pending, rec({ ...tool, id: pending.id, name: 'My edit (from this browser)' }));
  expect(f.show()).toEqual(notices);
  expect(f.cache.records.some(row => row.id === pending.id)).toBe(true);
  expect(f.rows().some(row => row.tool.id === pending.id)).toBe(false);
  f.cache.records = f.cache.records.filter(row => row.id !== 'tool.7');
  expect(f.show()).toEqual([]);
  expect(f.rows().find(row => row.tool.id === pending.id)?.number).toBe(7);
  // T1 to T6 are the last ones to go.
  f.cache.records = [...f.cache.records.filter(row => row.id !== 'tool.3'), rec({ ...f.earlier, id: 'tool.7', firmwareSlot: { t: 7, lengthOffset: 0 } })];
  expect(f.rows().length + f.show().length).toBe(999);
  expect(f.rows().some(row => row.number === 3)).toBe(true);
});
