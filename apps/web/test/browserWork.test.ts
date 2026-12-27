import { afterEach, expect, it, vi } from 'vitest';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { browserWork, openBrowserWork, installBrowserWork } from '../src/workspace/cloud/browserWork.ts';
import { BrowserWorkTable } from '../src/workspace/cloud/BrowserWorkDialog.ts';
import { all, root, text } from './tree.ts';

const tool = { ...SEED_TOOLS[0]!.tool, id: 'mine', name: 'Local mill' };
const row = { kind: 'tool' as const, id: tool.id, name: tool.name, content: tool, changed: '—' };
function setup(hostname = 'localhost') {
  vi.stubGlobal('location', { hostname });
  const cache = emptyCache();
  cache.records.push({ kind: 'tool', id: tool.id, content: tool, rev: 1, archivedAt: null, sha256: 'a'.repeat(64) });
  const persist = vi.fn(() => true);
  const change = vi.fn();
  const stop = installBrowserWork({ cache, rows: () => [row], subject: 'a', display: 'Alice', persist, change, allowed: () => true });
  return { cache, persist, change, stop };
}
afterEach(() => { vi.unstubAllGlobals(); browserWork.value = null; });

it('keeps the original, queues a fresh create and remembers the copy across reopening', async () => {
  const { cache, change, stop } = setup();
  await openBrowserWork();
  await browserWork.value!.copy([row]);
  expect(cache.pending).toHaveLength(1);
  const copy = cache.pending[0]!;
  expect(copy.id).not.toBe(tool.id);
  expect(copy).toMatchObject({ kind: 'tool', parent: null, content: { id: copy.id, name: tool.name } });
  expect(cache.records[0]?.content).toEqual(tool);
  expect(change).toHaveBeenCalledOnce();
  await openBrowserWork();
  expect(browserWork.value!.rows).toHaveLength(0);
  stop();
  expect(browserWork.value).toBeNull();
});

it('does not expose the view on production', async () => {
  const { stop } = setup('run.synthetos.com');
  await openBrowserWork();
  expect(browserWork.value).toBeNull();
  stop();
});

it('requires confirmation before queuing all rows', async () => {
  const { cache, stop } = setup();
  await openBrowserWork();
  async function click(label: string): Promise<void> {
    const el = root(BrowserWorkTable(browserWork.value!));
    const button = all(el, e => e.tag === 'button').find(e => text(e) === label);
    await (button!.props['onClick'] as () => unknown)();
  }
  await click('Copy all');
  expect(cache.pending).toHaveLength(0);
  await click('Cancel');
  expect(cache.pending).toHaveLength(0);
  await click('Copy all');
  await click('Confirm copy');
  expect(cache.pending).toHaveLength(1);
  stop();
});

it('does not send or forget an item if the browser cannot persist the queue', async () => {
  const { cache, persist, change, stop } = setup();
  persist.mockReturnValue(false);
  await openBrowserWork();
  await browserWork.value!.copy([row]);
  expect(cache.pending).toHaveLength(0);
  expect(change).not.toHaveBeenCalled();
  expect(browserWork.value!.rows).toHaveLength(1);
  stop();
});

it('does not replace a pending edit if the proposed account id collides', async () => {
  const { cache, stop } = setup();
  const uuid = vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-0000-0000-000000000000');
  const edit = { token: 'existing', kind: 'tool' as const, id: crypto.randomUUID(), parent: 1, content: tool };
  cache.pending.push(edit);
  try {
    await openBrowserWork();
    await browserWork.value!.copy([row]);
    expect(cache.pending).toEqual([edit]);
  } finally { uuid.mockRestore(); stop(); }
});

it('drops staged file copies when the batch cannot be persisted', async () => {
  const { projectContext } = await import('./syncFixtures.ts');
  const { zipFixture } = await import('./zipFixtures.ts');
  vi.stubGlobal('location', { hostname: 'localhost' });
  const projects = projectContext();
  const { p, blobs } = await zipFixture();
  for (const [id, blob] of blobs) await projects.records.put('blobs', id, blob);
  const original = await projects.records.keys('blobs');
  const item = { kind: 'project' as const, id: p.id, name: p.name, content: p, changed: '—' };
  const stop = installBrowserWork({ projects, cache: emptyCache(), rows: () => [item], subject: 'a', display: 'Alice',
    persist: () => false, change: vi.fn(), allowed: () => true });
  await openBrowserWork();
  await browserWork.value!.copy([item]);
  expect(browserWork.value!.message).toContain('queue');
  expect(await projects.records.keys('blobs')).toEqual(original);
  stop();
});

it('opens the view from the browser-only saved line and queues a single row', async () => {
  const { librarySavedLine } = await import('../src/workspace/cloud/SyncNotice.ts');
  const { librarySyncView } = await import('../src/workspace/cloud/librarySync.ts');
  const { cache, stop } = setup();
  const before = librarySyncView.value;
  try {
    librarySyncView.value = { ...before, mode: 'account', browserOnly: true };
    const link = root(librarySavedLine(true));
    expect(link.props['title']).toBe('Work in this browser');
    await (link.props['onClick'] as () => unknown)();
    const el = root(BrowserWorkTable(browserWork.value!));
    const copy = all(el, e => e.tag === 'button').find(e => text(e) === 'Copy to account');
    await (copy!.props['onClick'] as () => unknown)();
    expect(cache.pending).toHaveLength(1);
  } finally { librarySyncView.value = before; stop(); }
});

it('cannot enqueue a copy after switching accounts', async () => {
  const first = setup();
  await openBrowserWork();
  const pending = browserWork.value!.copy([row]);
  first.stop();
  const second = setup();
  await pending;
  expect(first.cache.pending).toHaveLength(0);
  expect(second.cache.pending).toHaveLength(0);
  second.stop();
});

it('explains the dash in the last change column', () => {
  const el = root(BrowserWorkTable({ rows: [row], display: 'Alice', busy: false, confirm: false, message: '', copy: vi.fn() }));
  const header = all(el, e => e.tag === 'th').find(e => text(e) === 'Last change');
  expect(header?.props['title']).toBe('A dash means this browser has no date for this item.');
});
