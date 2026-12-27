import { afterEach, expect, it } from 'vitest';
import { reconcile, remember } from '../src/workspace/cloud/cacheMerge.ts';
import { emptyCache, type CloudCache } from '../src/workspace/cloud/cloudCache.ts';
import { toolStore } from '../src/workspace/libraryStores.ts';
import { addTool, deleteTool, newTool, toolsByNumber, updateTool } from '../src/workspace/libraryTools.ts';

const initial = toolStore.value.peek();
afterEach(() => { toolStore.set(initial); });

it('fills the first free tool number and sorts for display without rearranging saved entries', () => {
  toolStore.set([]);
  addTool(3);
  addTool(1);
  const id = addTool();
  const entries = toolStore.value.peek();
  expect(toolsByNumber(entries).map(t => t.number)).toEqual([1, 2, 3]);
  expect(entries.map(t => t.number)).toEqual([3, 1, 2]);
  expect(entries.find(t => t.number === 2)?.tool.id).toBe(id);
  expect(deleteTool(id)).toBe(true);
  expect(deleteTool(id)).toBe(false);
  expect(toolStore.value.peek().map(t => t.number)).toEqual([3, 1]);
});

it('revises a tool once and preserves the last valid version after a rejected edit', () => {
  toolStore.set([]);
  const id = addTool();
  expect(updateTool(id, { name: 'Finisher' })).toBeNull();
  const saved = toolStore.value.peek();
  expect(saved[0]?.tool).toMatchObject({ id, name: 'Finisher', version: 2 });
  expect(updateTool(id, { geometry: { diameter: -1 } })).toEqual(expect.any(String));
  expect(toolStore.value.peek()).toEqual(saved);
});

const decode = (raw: string | null): CloudCache => raw === null ? emptyCache() : JSON.parse(raw) as CloudCache;
const tool = newTool(2);
const edit = (name: string) => ({
  kind: 'tool' as const, id: tool.id, token: name, parent: 1, content: { ...tool, name },
});

it('keeps a foreign pending edit as a distinct copy when this tab edits the same tool', () => {
  const earlier = edit('Roughing');
  const later = edit('Finishing');
  const raw = JSON.stringify({ ...emptyCache(), pending: [earlier] });
  const local = decode(raw);
  remember(local, raw, new Set([earlier.token]));
  local.pending = [later];
  const { next } = reconcile(local, raw, decode);
  expect(next.pending).toHaveLength(2);
  expect(next.pending).toContainEqual(later);
  const copy = next.pending.find(p => p.id !== tool.id);
  expect(copy?.id).toMatch(/^copy-/);
  expect(copy).toMatchObject({ parent: null, content: { ...tool, id: copy?.id, name: 'Roughing (from this browser)' } });
});

it('does not revive a consumed write while combining file deletions and import mappings', () => {
  const [done, localFile, remoteFile] = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)] as const;
  const raw = JSON.stringify({ ...emptyCache(), pending: [edit('Old')], fileDeletes: [done] });
  const local = decode(raw);
  remember(local, raw);
  local.fileDeletes = [localFile];
  local.imports['one'] = 'first';
  const remote = { ...emptyCache(), fileDeletes: [done, remoteFile], imports: { two: 'second' } };
  const { next } = reconcile(local, JSON.stringify(remote), decode);
  expect(next.pending).toEqual([]);
  expect(next.imports).toEqual({ one: 'first', two: 'second' });
  expect(next.fileDeletes?.sort()).toEqual([localFile, remoteFile]);
});
