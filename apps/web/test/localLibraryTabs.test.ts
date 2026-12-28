import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { memory } from './cloudLibraryFixtures.ts';
import { newTool, createMaterial, updateMaterial } from '../src/workspace/library.ts';
import { toolStore, ownMaterialStore } from '../src/workspace/libraryStores.ts';
import { fieldsFromForm, materialFormOf } from '../src/workspace/views/LibraryViews.ts';
import { saveToolDraft } from '../src/workspace/tools/saveTool.ts';
import { writeStored } from '../src/workspace/storage.ts';

beforeEach(() => { vi.stubGlobal('localStorage', memory()); });
afterEach(() => { vi.unstubAllGlobals(); });

it('editing T7 preserves T8 saved in another tab', () => {
  const first = { number: 7, store: null, tool: newTool(7) };
  const other = { number: 8, store: null, tool: newTool(8) };
  toolStore.set([first]);
  writeStored('tools.v2', [first, other]);
  expect(saveToolDraft(first, { ...first.tool, name: 'Spare' }, 7)).toBeNull();
  expect(toolStore.value.value).toMatchObject([{ tool: { name: 'Spare' } }, other]);
});

it('renaming a material preserves a separate addition in another tab', () => {
  ownMaterialStore.set([]);
  const fields = fieldsFromForm({ ...materialFormOf(null), name: 'Walnut', family: 'wood' }, null);
  if (typeof fields === 'string') throw Error(fields);
  const made = createMaterial(fields);
  if ('error' in made) throw Error(made.error);
  const first = ownMaterialStore.value.value[0]!;
  const other = { ...first, id: 'mine.oak', name: 'Oak' };
  writeStored('materials.own.v1', [first, other]);
  expect(updateMaterial(made.id, { ...fields, name: 'Black walnut' })).toBeNull();
  expect(ownMaterialStore.value.value).toMatchObject([{ name: 'Black walnut' }, other]);
});
