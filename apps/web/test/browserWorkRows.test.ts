import { expect, it } from 'vitest';
import { BUILTIN_MATERIALS, EMPTY_SETUP_RECORD, forkRecord } from '@synthetos/library';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import type { StoredBinding } from '../src/workspace/storage.ts';
import { browserWorkRows } from '../src/workspace/cloud/browserWorkRows.ts';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { machine, project, record } from './syncFixtures.ts';

function binding(name: string, rows: unknown[]): StoredBinding {
  const unexpected = (): never => { throw new Error('Listing must never change browser data'); };
  return { name, local: () => rows, keepLocal: unexpected, show: unexpected, connect: unexpected, disconnect: unexpected };
}

it('lists the local versions behind identical and changed account records, but never account-only data', () => {
  const cache = emptyCache();
  const plate = project();
  const remote = { ...plate, name: 'Account copy' };
  cache.records.push(record('machine', machine), record('project', remote), record('project', project('remote')));
  const before = structuredClone(cache);
  const rows = browserWorkRows([binding('machines', [machine])], [{ kind: 'project', id: plate.id, content: plate }], cache);
  expect(rows).toMatchObject([
    { kind: 'machine', id: machine.id, name: machine.name, hidden: true, content: machine, changed: expect.stringMatching(/^Created .*2026/) },
    { kind: 'project', id: plate.id, name: 'Plate', hidden: true, content: plate, changed: expect.stringContaining('2026') },
  ]);
  expect(cache).toEqual(before);
});

it('keeps different IDs with the same name even when one has a pending account write', () => {
  const cache = emptyCache();
  cache.pending.push({ kind: 'project', id: 'one', token: 'pending', content: project('one'), parent: null });
  const projects = [project('one'), project('two')].map(content => ({ kind: 'project' as const, id: content.id, content }));
  expect(browserWorkRows([], projects, cache).map(r => [r.id, r.name])).toEqual([['one', 'Plate'], ['two', 'Plate']]);
});

it('omits untouched built-ins while preserving edited tools, user materials and resolved forks', () => {
  const seed = SEED_TOOLS[0]!;
  const parent = BUILTIN_MATERIALS[0]!;
  const fork = forkRecord('material', parent, 'mine.fork');
  if (!fork.ok) throw new Error('Invalid material fixture');
  const rows = browserWorkRows([
    binding('tools.v2', [{ ...seed, tool: { ...seed.tool, name: 'My cutter' } }, ...SEED_TOOLS.slice(1)]),
    binding('materials.own.v1', [parent, { ...parent, id: 'mine.material' }]),
    binding('materials.v2', [fork.value]),
  ], [], emptyCache());
  expect(rows).toMatchObject([
    { kind: 'tool', id: seed.tool.id, name: 'My cutter', changed: '—', content: { firmwareSlot: { t: seed.number } } },
    { kind: 'material', id: 'mine.material', changed: '—' },
    { kind: 'material', id: 'mine.fork', content: { forkOf: { id: parent.id } } },
  ]);
});

it('omits setup records and uses the project update date, never an invented date', () => {
  const local = { ...project(), updatedAt: '2028-05-04T12:00:00Z' };
  const unknown = { ...project('legacy'), updatedAt: 'unknown' };
  const rows = browserWorkRows([], [
    { kind: 'setup', id: EMPTY_SETUP_RECORD.id, content: EMPTY_SETUP_RECORD },
    { kind: 'project', id: local.id, content: local },
    { kind: 'project', id: unknown.id, content: unknown },
  ], emptyCache());
  expect(rows.map(r => r.changed)).toEqual([expect.stringContaining('2028'), expect.stringMatching(/^Created .*2026/)]);
});

it('uses a recorded tool update or material creation date without adding timestamps', () => {
  const tool = { ...SEED_TOOLS[0]!.tool, id: 'custom.tool', updatedAt: '2026-05-01T12:00:00Z' };
  const material = { ...BUILTIN_MATERIALS[0]!, id: 'custom.stock', createdAt: '2025-10-03T12:00:00Z' };
  const rows = browserWorkRows([
    binding('tools.v2', [{ tool, number: 7, store: null }]),
    binding('materials.own.v1', [material]),
  ], [], emptyCache());
  expect(rows.map(r => r.changed)).toEqual(['1 May 2026', 'Created 3 Oct 2025']);
  expect(material).not.toHaveProperty('updatedAt');
});
