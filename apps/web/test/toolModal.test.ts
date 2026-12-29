import { ToolModal } from '../src/workspace/views/tools/ToolModal.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { ToolDetailsTab } from '../src/workspace/views/tools/ToolDetailsTab.tsx';
import { toolMaterialLabel, toolCoatingLabel } from '../src/workspace/tools/labels.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { readTool } from '@synthetos/library';
import { newTool, toolStore } from '../src/workspace/library.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { parseLength, formatLength, formatChipload, formatSurfaceSpeed } from '../src/workspace/tools/units.ts';
import { freeToolNumber } from '../src/workspace/tools/freeNumber.ts';
import { toolDisplayName } from '../src/workspace/tools/displayName.ts';
import { saveToolDraft } from '../src/workspace/tools/saveTool.ts';
afterEach(() => toolStore.set(SEED_TOOLS));
describe('tool units', () => {
  it.each([['0.25', 6.35], ['1/4', 6.35], ['1 1/4', 31.75]])('accepts %s inches', (raw, mm) => expect(parseLength(raw, 'in')).toBe(mm));
  it.each(['1/0', '1/4junk', '-1', 'Infinity', '', '1e2', '1 2', '1//4'])('refuses %s', raw => expect(parseLength(raw, 'in')).toBeNull());
  it('keeps a positive diameter visible and editable below the usual rounding threshold', () => {
    expect(formatLength(0.0001, 'mm')).toBe('0.0001');
    for (const unit of ['mm', 'in'] as const) {
      const shown = formatLength(0.0001, unit);
      expect(parseLength(shown, unit)).toBeCloseTo(0.0001, 8);
      expect(formatLength(0, unit)).toBe('0');
    }
  });

  it('round trips a quarter inch exactly and trims display precision', () => {
    expect(formatLength(6.35, 'in')).toBe('0.25'); expect(parseLength(formatLength(6.35, 'in'), 'in')).toBe(6.35);
    expect(formatLength(6.35, 'mm')).toBe('6.35'); expect(formatLength(3.175, 'in')).toBe('0.125');
    expect(parseLength('1/4', 'mm')).toBeNull();
  });
});
it('fills the first gap, including in an unsorted table', () => expect(freeToolNumber([9, 1, 2, 7, 4, 6, 3, 5].map(number => ({ number })))).toBe(8));
it('empty and old generated names follow diameter; custom names stay', () => {
  const t = newTool(9); expect(readTool(t).ok).toBe(true); expect(toolDisplayName(t)).toBe('3.175 mm end mill');
  expect(toolDisplayName({ ...t, name: 'T9 tool', type: 'ball', geometry: { ...t.geometry, diameter: 6.35 } })).toBe('6.35 mm ball nose');
  expect(toolDisplayName({ ...t, name: 'My cutter' })).toBe('My cutter');
});
it('unsaved drafts do not create or alter a tool; save validates before writing', () => {
  const t = newTool(7); const before = toolStore.value.value;
  expect(toolStore.value.value).toBe(before);
  expect(saveToolDraft(null, t, 1)).toContain('already'); expect(toolStore.value.value).toBe(before);
  expect(saveToolDraft(null, { ...t, geometry: { ...t.geometry, diameter: -1 } }, 7)).not.toBeNull(); expect(toolStore.value.value).toBe(before);
  expect(saveToolDraft(null, t, 7)).toBeNull(); expect(toolStore.value.value).toHaveLength(before.length + 1);
});
it('saving an edit is atomic and refuses concurrent edits', () => {
  const original = SEED_TOOLS[0]!; const draft = { ...original.tool, name: 'Edited' };
  expect(saveToolDraft(original, draft, 8)).toBeNull();
  expect(toolStore.value.value.find(e => e.number === 8)?.tool).toMatchObject({ name: 'Edited', version: original.tool.version + 1 });
  expect(saveToolDraft(original, draft, 9)).toContain('changed');
});

it('converts chipload to inches per tooth with four-decimal rounding', () => {
  expect(formatChipload(0.0508, 'in')).toBe('0.002');
  expect(formatChipload(0.07, 'in')).toBe('0.0028');
  expect(formatChipload(0.07, 'mm')).toBe('0.07');
});
it('converts surface speed to whole feet per minute', () => {
  expect(formatSurfaceSpeed(30.48, 'in')).toBe('100');
  expect(formatSurfaceSpeed(100, 'in')).toBe('328');
  expect(formatSurfaceSpeed(30.48, 'mm')).toBe('30.48');
});

it('uses shared display labels while keeping material and coating values unchanged', () => {
  expect(['carbide', 'hss', 'cobalt'].map(toolMaterialLabel)).toEqual(['Carbide', 'HSS', 'Cobalt']);
  expect(['uncoated', 'TiN', 'TiCN', 'ZrN', 'diamond'].map(toolCoatingLabel)).toEqual(['Uncoated', 'TiN', 'TiCN', 'ZrN', 'diamond']);
  const html = renderToString(h(ToolDetailsTab, { tool: newTool(7), editing: false, set: () => undefined }));
  expect(html).toContain('value="carbide"');
  expect(html).toContain('Carbide</option>');
  expect(html).toContain('value="uncoated"');
  expect(html).toContain('Uncoated</option>');
});
it('shows tool-life controls only while editing an existing tool', () => {
  const props = { tool: newTool(7), set: () => undefined };
  const add = renderToString(h(ToolDetailsTab, { ...props, editing: false }));
  expect(add).not.toContain('Cut so far'); expect(add).not.toContain('Reset');
  const edit = renderToString(h(ToolDetailsTab, { ...props, editing: true }));
  expect(edit).toContain('Not used in a job yet.'); expect(edit).not.toContain('Reset');
  const used = renderToString(h(ToolDetailsTab, { ...props, tool: { ...props.tool, life: { minutes: 12, byMaterial: [] } }, editing: true }));
  expect(used).toContain('Cut so far: 12 min'); expect(used).toContain('Reset');
});

it('catalog preview reuses all tabs read-only, hides number/delete, and offers a draft or the owned tool', () => {
  const tool = { ...newTool(7), manufacturer: 'Maker', partNumber: 'Part-1' };
  const preview = { tool, onAdd: () => undefined, onOpen: () => undefined };
  const html = renderToString(h(ToolModal, { entry: null, onClose: () => undefined, preview }));
  expect(html).toContain('Maker Part-1');
  for (const tab of ['Shape', 'Details', 'Where to buy', 'Cutting data']) expect(html).toContain(tab);
  expect(html).toContain('disabled'); expect(html).toContain('data-action="catalog-add"');
  expect(html).not.toContain('data-tool-field="number"'); expect(html).not.toContain('tool-delete');
  expect(html).not.toContain('data-action="add-link"'); expect(html).not.toContain('data-action="remove-link"');
  expect(html).not.toContain('Cut so far'); expect(html).not.toContain('save-tool');
  const owned = renderToString(h(ToolModal, { entry: null, onClose: () => undefined, preview: { ...preview, existing: { tool, number: 9, store: null } } }));
  expect(owned).toContain('In your tools as T9'); expect(owned).toContain('Open T9'); expect(owned).not.toContain('data-action="catalog-add"');
});

it('explains the tool number and marks stickout optional', () => {
  const html = renderToString(h(ToolModal, { entry: null, onClose: () => undefined }));
  expect(html).toContain('Pick any free number. Your tool changes use it.');
  expect(html).toContain('Stickout (optional)');
  expect(html).toContain('placeholder="Optional"');
  expect(html).toContain('How far the bit sticks out of the collet.');
});

it('does not offer deletion through a stale editor after a sync update', () => {
  const entry = SEED_TOOLS[0]!;
  const render = () => renderToString(h(ToolModal, { entry, onClose: () => undefined }));
  expect(render()).toContain('data-action="tool-delete"');
  toolStore.value.value = [{ ...entry, tool: { ...entry.tool, notes: 'Remote' } }];
  expect(render()).not.toContain('data-action="tool-delete"');
});

it('renders the title, source and actions for new, catalog and existing tools', () => {
  const entry = SEED_TOOLS[0]!;
  const catalog = { ...entry.tool, partNumber: 'M42', manufacturer: 'Maker' };
  const onClose = () => undefined;
  const blank = renderToString(h(ToolModal, { entry: null, onClose }));
  const draft = renderToString(h(ToolModal, { entry: null, catalog, onClose }));
  const edit = renderToString(h(ToolModal, { entry, onClose }));
  for (const html of [blank, draft, edit]) {
    expect(html).toContain('<header class="dialog-head"><h2 id="tool-modal-title">');
    expect(html).toContain('data-action="cancel-tool">Cancel</button>');
    expect(html).toContain('aria-label="Length units"');
  }
  for (const html of [blank, draft]) {
    expect(html).toContain('id="tool-modal-title">Add a tool</h2>');
    expect(html).toContain('data-action="save-tool">Add a tool</button>');
    expect(html).not.toContain('tool-delete');
  }
  expect(blank).not.toContain('catalog-banner');
  expect(draft).toContain('<p class="catalog-banner">From the Onsrud catalog: M42,');
  expect(draft).toContain('data-action="catalog-back">Back to catalog</button>');
  expect(edit).toContain(`id="tool-modal-title">Edit T${entry.number} · ${toolDisplayName(entry.tool)}</h2>`);
  expect(edit).toContain('data-action="save-tool">Save</button>');
});
