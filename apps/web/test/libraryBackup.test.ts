import { expect, it } from 'vitest';
import { BUILTIN_MATERIALS, type LibraryFork } from '@synthetos/library';
import { machine } from './jobModelFixtures.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { exportLibrary, previewLibrary, type Library } from '../src/workspace/libraryBackup.ts';

const fresh: Library = { machines: [], tools: SEED_TOOLS, materials: [], forks: [] };
const base = BUILTIN_MATERIALS[0]!;
const fork: LibraryFork = { kind: 'material', id: 'mine.fork', version: 2, forkOf: { id: base.id, version: base.version }, edits: { name: 'My copy' } };
const tool = { number: 7, store: 'SKU-7', tool: { ...SEED_TOOLS[0]!.tool, id: 'mine.test', name: 'Finisher' } };
const library: Library = { machines: [machine()], tools: [...SEED_TOOLS, tool], materials: [{ ...base, name: 'Test', id: 'mine.test' }], forks: [fork] };
const file = () => JSON.parse(exportLibrary(library)) as Record<string, unknown>;

it('round trips profiles, T numbers, SKU, material copies and originals without including seeds', () => {
  const data = file();
  expect(data['formatVersion']).toBe(1);
  expect(new Date(String(data['exportedAt'])).toISOString()).toBe(data['exportedAt']);
  expect(data['tools']).toEqual([tool]);
  const first = previewLibrary(JSON.stringify(data), fresh);
  expect(first.counts).toEqual({ new: 4, same: 0, different: 0, invalid: 0 });
  expect(first.next).toEqual(library);
  expect(fresh.machines).toEqual([]);
  const repeat = previewLibrary(exportLibrary(library), first.next);
  expect(repeat.counts.same).toBe(4);
  expect(repeat.next).toEqual(library);
});

it('keeps older, newer and repeated IDs in the file distinct without changing the originals', () => {
  const data = { ...file(), machines: [machine(), { ...machine(), revision: 3 }, { ...machine(), revision: 1 }],
    tools: [tool, { ...tool, tool: { ...tool.tool, version: 2 } }],
    forks: [{ ...fork, edits: { name: 'Different' } }], materials: [{ ...base, id: fork.id }] };
  const plan = previewLibrary(JSON.stringify(data), { ...library, machines: [{ ...machine(), revision: 2 }] });
  expect(plan.counts).toEqual({ new: 0, same: 2, different: 5, invalid: 0 });
  expect(plan.next.machines.map(m => m.revision)).toEqual([2, 1, 3]);
  expect(new Set(plan.next.machines.map(m => m.id)).size).toBe(3);
  expect(plan.next.tools.at(-1)?.number).toBe(8);
  expect(plan.next.tools.at(-1)?.tool.name).toContain('(from this browser)');
  expect(plan.next.forks[0]).toEqual(fork);
  expect(plan.next.forks[1]?.edits['name']).toContain('Different');
  expect(plan.next.materials.at(-1)?.id).not.toBe(fork.id);
  expect(plan.rows.filter(row => row.status === 'different')).toHaveLength(5);
});

it('reserves built-ins and reports a reassigned T number', () => {
  const plan = previewLibrary(JSON.stringify({ ...file(), tools: [{ ...tool, number: 1 }], materials: [base] }), fresh);
  expect(plan.next.tools.at(-1)?.number).toBe(7);
  expect(plan.next.materials).toEqual([]);
  expect(plan.counts.invalid).toBe(1);
  expect(plan.rows.some(row => row.detail.includes('T1 → T7'))).toBe(true);
});

it('skips malformed entries individually, including unresolved edits', () => {
  const plan = previewLibrary(JSON.stringify({ ...file(), machines: [null, machine(), { ...machine(), travel: {} }],
    tools: [{ ...tool, number: -1 }, { ...tool, tool: {} }], materials: [{ id: 'bad' }],
    forks: [{ ...fork, edits: { name: 5 } }] }), fresh);
  expect(plan.counts).toEqual({ new: 1, same: 0, different: 0, invalid: 6 });
  expect(plan.next).toEqual({ ...fresh, machines: [machine()] });
});

it('rejects newer versions and unrelated or broken files before any writes', () => {
  expect(() => previewLibrary(JSON.stringify({ ...file(), formatVersion: 2 }), fresh)).toThrow(/newer/);
  for (const input of ['{}', 'null', 'bad', JSON.stringify({ ...file(), tools: null })]) {
    expect(() => previewLibrary(input, fresh)).toThrow(/Library/);
  }
});

it('includes edited starter tools and preserves high local T numbers', () => {
  const seed = SEED_TOOLS[0]!;
  const edited = { ...seed, tool: { ...seed.tool, name: 'Custom rougher' } };
  const high = { ...tool, number: 1001 };
  const text = exportLibrary({ ...fresh, tools: [edited, ...SEED_TOOLS.slice(1), high] });
  const plan = previewLibrary(text, fresh);
  expect(plan.counts).toEqual({ new: 1, same: 0, different: 1, invalid: 0 });
  expect(plan.next.tools[0]).toEqual(seed);
  expect(plan.next.tools.at(-2)?.tool.name).toContain('Custom rougher');
  expect(plan.next.tools.at(-1)).toEqual(high);
});

it('recognises previous copies across all four collections without hiding later edits', () => {
  const changes = { ...file(), machines: [{ ...machine(), revision: 3 }],
    tools: [{ ...tool, tool: { ...tool.tool, version: 2, firmwareSlot: { t: 7, lengthOffset: 2 } } }],
    materials: [{ ...library.materials[0], name: 'Dark maple' }],
    forks: [{ ...fork, edits: { name: 'New fork' } }] };
  const text = JSON.stringify(changes);
  const first = previewLibrary(text, library);
  expect(first.counts.different).toBe(4);
  const repeat = previewLibrary(text, JSON.parse(JSON.stringify(first.next)) as Library);
  expect(repeat.counts).toEqual({ new: 0, same: 4, different: 0, invalid: 0 });
  expect(repeat.next).toEqual(first.next);
  const edited = previewLibrary(JSON.stringify({ ...changes, machines: [{ ...machine(), revision: 4 }],
    tools: [{ ...changes.tools[0], store: 'Different' }] }), first.next);
  expect(edited.counts.different).toBe(2);
});

it('recognises a new tool assigned a free T number on the first import', () => {
  const text = JSON.stringify({ ...file(), tools: [{ ...tool, number: 1 }] });
  const first = previewLibrary(text, fresh);
  const repeat = previewLibrary(text, first.next);
  expect(repeat.counts.same).toBe(4);
  expect(repeat.next.tools).toEqual(first.next.tools);
});

it('recognizes the default slot added by sync without ignoring actual offset changes', async () => {
  const { fromRecords, toRecords } = await import('../src/workspace/cloud/libraryRecords.ts');
  const text = exportLibrary({ ...fresh, tools: [{ ...tool, store: null }] });
  for (const initial of [fresh, { ...fresh, tools: [...SEED_TOOLS, { ...tool, store: null, tool: { ...tool.tool, name: 'Different' } }] }]) {
    const first = previewLibrary(text, initial).next;
    const tools = fromRecords('tools.v2', toRecords('tools.v2', first.tools)) as Library['tools'];
    const again = previewLibrary(text, { ...first, tools });
    expect(again.counts.same).toBe(1);
    expect(again.next.tools).toEqual(tools);
    const changed = tools.map(e => ({ ...e, tool: { ...e.tool, firmwareSlot: { t: e.number, lengthOffset: 1 } } }));
    expect(previewLibrary(text, { ...first, tools: changed }).counts.different).toBe(1);
  }
});
