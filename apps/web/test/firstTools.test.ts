import { afterEach, describe, expect, it, vi } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import type { CloudRecord } from '@synthetos/contracts';
import type { Tool } from '@synthetos/library';
import { SetupSection } from '../src/projects/projectSetupTab.tsx';
import { EMPTY_SETUP, type Project } from '../src/projects/store.ts';
import { demoFile, demoSetup, DEMO_STOCK, DEMO_TOOL } from '../src/wizard/demoProject.ts';
import { demoGcode } from '../src/wizard/demoProgram.ts';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { fromRecords } from '../src/workspace/cloud/libraryRecords.ts';
import { toolCopyAllocator } from '../src/workspace/cloud/copyToolNumber.ts';
import { drainQueue, enqueue, visibleRecords } from '../src/workspace/cloud/syncQueue.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { toolStore, type ToolEntry } from '../src/workspace/library.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { runTools } from '../src/workspace/run/reviewedRun.ts';
import { SAMPLES } from '../src/workspace/samples.ts';
import { loadStoredLibraries, readStored, writeStored } from '../src/workspace/storage.ts';
import { ToolModal } from '../src/workspace/views/tools/ToolModal.ts';
import { ToolsView } from '../src/workspace/views/tools/ToolsView.tsx';
import { client } from './cloudLibraryFixtures.ts';
import { LEGACY_SEED_TOOLS } from './legacySeedTools.ts';

const own: Tool = { ...SEED_TOOLS[0]!.tool, id: 'mine.one', name: 'My end mill' };
const mine = (number: number, tool = own): ToolEntry => ({ number, store: null, tool });
const demo = (number: number): ToolEntry => mine(number, DEMO_TOOL);
const numbers = (list: readonly ToolEntry[]) => list.map(e => [e.number, e.tool.id]);
const record = (tool: Tool, t: number, archivedAt: number | null = null): CloudRecord =>
  ({ kind: 'tool', id: tool.id, content: { ...tool, firmwareSlot: { t, lengthOffset: 0 } }, rev: 1, archivedAt, sha256: 'a'.repeat(64) });
const memory = () => {
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); } });
};
const stored = () => readStored('tools.v2', (v): v is ToolEntry[] => Array.isArray(v));

afterEach(() => { vi.unstubAllGlobals(); toolStore.set([]); currentFile.value = null; });

describe('My tools holds only the person’s own bits', () => {
  it('starts empty, so the first tool from the catalog becomes T1', () => {
    expect(toolStore.value.value).toEqual([]);
    expect(renderToString(h(ToolModal, { entry: null, catalog: own, onClose: () => undefined }))).toContain('It becomes T1.');
    expect(renderToString(h(ToolsView, null))).toContain('No tools yet. Choose Add a tool.');
  });
  it('drops untouched samples and the untouched demo bit from a stored library, once', () => {
    memory();
    const edited = { ...SEED_TOOLS[1]!, tool: { ...SEED_TOOLS[1]!.tool, notes: 'Mine' } };
    const moved = { ...SEED_TOOLS[2]!, number: 9 };
    writeStored('tools.v2', [LEGACY_SEED_TOOLS[0]!, edited, moved, SEED_TOOLS[3]!, mine(7), demo(8)]);
    loadStoredLibraries();
    expect(numbers(toolStore.value.value)).toEqual([[2, 'seed.t2'], [9, 'seed.t3'], [7, 'mine.one']]);
    expect(stored()).toEqual(toolStore.value.value);
  });
  it('keeps a demo bit the person changed', () => {
    memory();
    writeStored('tools.v2', [mine(8, { ...DEMO_TOOL, geometry: { ...DEMO_TOOL.geometry, diameter: 6.2 } }), mine(9, { ...DEMO_TOOL, id: `${DEMO_TOOL.id}.2` })]);
    loadStoredLibraries();
    expect(numbers(toolStore.value.value)).toEqual([[8, DEMO_TOOL.id]]);
  });
});

describe('an account library', () => {
  it('shows no samples, saved or not, and keeps an edited one and the person’s numbers', () => {
    const cache = emptyCache();
    const edited = { ...SEED_TOOLS[1]!.tool, name: 'My 6 mm' };
    cache.records = [record(SEED_TOOLS[0]!.tool, 1), record(edited, 2), record(own, 7), record(DEMO_TOOL, 8), record(SEED_TOOLS[4]!.tool, 5, 1)];
    expect(numbers(fromRecords('tools.v2', visibleRecords(cache)) as ToolEntry[])).toEqual([[2, 'seed.t2'], [7, 'mine.one']]);
  });
  it('gives a person’s first tool the number it asks for', () => {
    const cache = emptyCache();
    cache.records = [record(SEED_TOOLS[0]!.tool, 1)];
    const copy = { ...own, firmwareSlot: { t: 1, lengthOffset: 0 } };
    expect(toolCopyAllocator(cache)(copy).firmwareSlot).toEqual({ t: 1, lengthOffset: 0 });
  });
  it('forgets an old queued removal of a sample the account never held', async () => {
    const cache = emptyCache(), api = client();
    enqueue(cache, 'tool', 'seed.t3', null);
    const hooks = { persist: () => true, change: () => undefined, notice: () => undefined };
    expect(await drainQueue(cache, api, () => true, new AbortController().signal, hooks)).toBe('saved');
    expect(cache.pending).toEqual([]);
    expect(api.put).not.toHaveBeenCalled();
    expect(api.archive).not.toHaveBeenCalled();
  });
});

describe('the demo project brings its own tools', () => {
  const project = (over: Partial<Project>): Project =>
    ({ v: 1, id: 'p', name: 'Name plate', description: '', cover: null, images: [], files: [], links: [], setup: EMPTY_SETUP, jobs: [], tags: [], createdAt: '', updatedAt: '', ...over });
  const file = (number: number) => {
    const f = demoFile(number);
    return { id: 'f', name: f.name, size: f.size, hash: '', role: 'gcode' as const, note: '', addedAt: '' };
  };
  const chips = (p: Project) => [...renderToString(h(SetupSection, { project: p, onView: () => undefined }))
    .matchAll(/aria-pressed="(true|false)" title="([^"]*)"/g)].map(m => `${m[1] === 'true' ? '* ' : ''}${m[2]!.replaceAll('&quot;', '"')}`);
  const CHIPS = ['T1 3.175 mm 2-flute up-cut', 'T2 6 mm 3-flute ZrN', 'T3 3.175 mm ball nose', 'T4 90° V-bit', 'T5 5 mm carbide drill', 'T6 6.35 mm O-flute'];

  it('lists its end mill and the samples under Tools used, without the person’s tool', () => {
    toolStore.set([mine(1)]);
    const setup = demoSetup(null, demo(7), DEMO_STOCK);
    expect(chips(project({ files: [file(7)], setup }))).toEqual(['* T7 1/4" 2-flute end mill', ...CHIPS]);
    // An older demo project keeps the number in its file.
    expect(chips(project({ files: [file(8)], setup: demoSetup(null, demo(8), DEMO_STOCK) }))[0]).toBe('* T8 1/4" 2-flute end mill');
    // Taking the bit off the list does not turn the demo into another project.
    expect(chips(project({ files: [file(7)] }))).toEqual(['T7 1/4" 2-flute end mill', ...CHIPS]);
  });
  it('keeps a recorded sample visible when a personal cutter now has its number', () => {
    toolStore.set([mine(1)]);
    const { id, name, version } = SEED_TOOLS[0]!.tool;
    const setup = { ...EMPTY_SETUP, tools: [{ id, name, version, number: 1 }] };
    expect(chips(project({ setup }))).toEqual([
      '* T1 3.175 mm 2-flute up-cut (recorded version unavailable)', 'T1 My end mill',
    ]);
  });
  it('lists My tools in every other project', () => {
    toolStore.set([mine(1)]);
    expect(chips(project({ name: 'Bracket' }))).toEqual(['T1 My end mill']);
  });
  it('reads the open demo program with the demo’s tools and any other file with My tools', () => {
    toolStore.set([mine(1)]);
    const open = (text: string) => { currentFile.value = { name: 'name-plate.nc', bytes: new TextEncoder().encode(text) }; };
    open(demoGcode(8));
    expect(numbers(runTools.value)).toEqual([[8, DEMO_TOOL.id], ...SEED_TOOLS.map(e => [e.number, e.tool.id])]);
    // An older demo made after the samples were deleted uses a low number.
    open(demoGcode(1));
    expect(numbers(runTools.value).filter(([n]) => n === 1)).toEqual([[1, DEMO_TOOL.id]]);
    // A sample file from the Job page names the samples too.
    open(SAMPLES[0]!.text());
    expect(runTools.value).toEqual(SEED_TOOLS);
    open('T1 M6\nG0 X1\n');
    expect(runTools.value).toEqual([mine(1)]);
    currentFile.value = null;
    expect(runTools.value).toEqual([mine(1)]);
  });
});
