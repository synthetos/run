import { afterEach, expect, it, vi } from 'vitest';
import { toolStore, type ToolEntry } from '../src/workspace/library.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { saveToolDraft } from '../src/workspace/tools/saveTool.ts';
import { ToolsView } from '../src/workspace/views/tools/ToolsView.tsx';
import { ToolModal } from '../src/workspace/views/tools/ToolModal.ts';
import { ToolDrawing } from '../src/workspace/toolDrawing/ToolDrawing.ts';
import { all, one, rootUntil, text } from './tree.ts';

const hooks = vi.hoisted(() => ({ index: 0, values: [] as unknown[] }));
vi.mock('preact/hooks', async original => ({
  ...await original<typeof import('preact/hooks')>(),
  useEffect: () => undefined,
  useState(initial: unknown) {
    const slot = hooks.index++;
    if (!(slot in hooks.values)) hooks.values[slot] = initial;
    return [hooks.values[slot], (value: unknown) => { hooks.values[slot] = value; }];
  },
}));
afterEach(() => {
  hooks.values = [];
  toolStore.value.value = SEED_TOOLS;
});
function view() {
  hooks.index = 0;
  return rootUntil(ToolsView(), [ToolModal, ToolDrawing]);
}
function entry(): ToolEntry {
  return one(view(), el => el.tag === 'ToolModal').props['entry'] as ToolEntry;
}
function open() {
  toolStore.value.value = SEED_TOOLS;
  (one(view(), el => el.props['data-tool-row'] === 1).props['onClick'] as () => void)();
  return entry();
}

it('refuses to overwrite an edit received while the tool dialog was open', () => {
  const original = open();
  const remote = { ...original, tool: { ...original.tool, notes: 'Remote edit' } };
  toolStore.value.value = [remote, ...SEED_TOOLS.slice(1)];
  expect(saveToolDraft(entry(), { ...original.tool, name: 'My draft' }, original.number)).toContain('changed');
  expect(toolStore.value.value[0]).toEqual(remote);
});
it('keeps the draft visible if another browser removes the tool', () => {
  const original = open();
  toolStore.value.value = SEED_TOOLS.slice(1);
  expect(entry()).toEqual(original);
  expect(saveToolDraft(entry(), original.tool, original.number)).toContain('changed');
});
it('still saves after a refresh that only replaces object references', () => {
  const original = open();
  toolStore.value.value = structuredClone(SEED_TOOLS);
  expect(saveToolDraft(entry(), { ...original.tool, notes: 'Local edit' }, original.number)).toBeNull();
  expect(toolStore.value.value[0]?.tool.notes).toBe('Local edit');
});

it('filters My tools by displayed name or part number within the selected type', () => {
  const search = (value: string): void => {
    const field = one(view(), el => el.props['aria-label'] === 'Search my tools');
    (field.props['onInput'] as (event: unknown) => void)({ currentTarget: { value } });
  };
  const numbers = () => all(view(), el => el.tag === 'tr' && 'data-tool-row' in el.props).map(row => row.props['data-tool-row']);
  search('  nl-3f-6  ');
  expect(numbers()).toEqual([2]);
  search('BALL NOSE');
  expect(numbers()).toEqual([3]);
  (one(view(), el => el.tag === 'button' && text(el) === 'End mills').props['onClick'] as () => void)();
  expect(numbers()).toEqual([]);
  expect(text(view())).toContain('No matching tools');
  search('');
  expect(numbers()).toContain(1);
  expect(numbers()).not.toContain(3);
  expect(toolStore.value.value).toEqual(SEED_TOOLS);
});
