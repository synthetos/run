import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, expect, it, vi } from 'vitest';
import { BUILTIN_MATERIALS } from '@synthetos/library';
import { DrawingImport } from '../src/projects/projectJobs.tsx';
import type { ImportRequest } from '../src/projects/projectMedia.tsx';
import { checkDrawing } from '../src/projects/useInJob.ts';
import { ReportDialog } from '../src/report/ReportDialog.tsx';
import { closeReport, openReport, reportRequest } from '../src/report/state.ts';
import { myMaterialStore, ownMaterialStore } from '../src/workspace/library.ts';
import { lastExport } from '../src/workspace/backupHistory.ts';
import { exportLibrary } from '../src/workspace/libraryBackup.ts';
import {
  createMaterial, deleteMaterial, doNotMachine, editMyMaterial, forkMaterial,
  material, materialView, myMaterialCount, updateMaterial,
} from '../src/workspace/materials.ts';
import { LibraryBackup } from '../src/workspace/views/LibraryBackup.tsx';
import { MaterialForm } from '../src/workspace/views/MaterialForm.tsx';
import { MaterialInspector } from '../src/workspace/views/MaterialInspector.tsx';
import { all, byAttr, one, root, text, type El } from './tree.ts';

// Replay the rendered tree after each action. Effects that need a DOM stay off.
const hooks = vi.hoisted(() => ({ index: 0, values: [] as unknown[] }));
vi.mock('preact/hooks', async importOriginal => ({
  ...await importOriginal<typeof import('preact/hooks')>(),
  useEffect: () => undefined,
  useLayoutEffect: () => undefined,
  useRef: (current: unknown) => ({ current }),
  useMemo: (compute: () => unknown) => compute(),
  useState(initial: unknown) {
    const slot = hooks.index++;
    if (!(slot in hooks.values)) hooks.values[slot] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[slot], (value: unknown) => { hooks.values[slot] = value; }];
  },
}));

const base = BUILTIN_MATERIALS.find(m => !doNotMachine(m))!;
const originals = ownMaterialStore.value.peek();
const copies = myMaterialStore.value.peek();
afterEach(() => {
  closeReport();
  ownMaterialStore.set(originals);
  myMaterialStore.set(copies);
  hooks.values = [];
  vi.unstubAllGlobals();
});

function replay(render: () => El) {
  return () => { hooks.index = 0; return render(); };
}
function fire(el: El, event = 'onClick', currentTarget: object = {}) {
  const handler = el.props[event] as (e: object) => void;
  handler({ preventDefault: vi.fn(), currentTarget });
}
const action = (tree: El, name: string) => one(tree, byAttr('data-action', name));
const button = (tree: El, label: string) => one(tree, el => el.tag === 'button' && text(el) === label);
const report = replay(() => root(ReportDialog({ model: null, view: 'Library', build: { version: '1.0.0', sha: 'a'.repeat(40) } })));

it('requires a category and a description before offering a prefilled issue', () => {
  openReport({ origin: 'menu' });
  expect(action(report(), 'report-next').props['disabled']).toBe(true);
  fire(one(report(), byAttr('data-report-kind', 'run')));
  expect(action(report(), 'report-next').props['disabled']).toBe(false);
  fire(action(report(), 'report-next'));
  fire(one(report(), byAttr('id', 'report-title')), 'onInput', { value: 'Lost & found' });
  fire(one(report(), byAttr('id', 'report-happened')), 'onInput', { value: '  ' });
  expect(action(report(), 'report-open').props['disabled']).toBe(true);
  fire(one(report(), byAttr('id', 'report-happened')), 'onInput', { value: 'The list disappeared' });
  const link = one(report(), byAttr('data-report', 'open'));
  expect(link.props).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' });
  const url = new URL(String(link.props['href']));
  expect(url.origin + url.pathname).toBe('https://github.com/synthetos/run/issues/new');
  expect(url.searchParams.get('title')).toContain('Lost & found');
  expect(url.searchParams.get('body')).toContain('The list disappeared');
  fire(action(report(), 'report-close'));
  expect(reportRequest.peek()).toBeNull();
});

it('retains the draft when going back to change category', () => {
  openReport({ origin: 'menu', kind: 'run' });
  fire(one(report(), byAttr('id', 'report-title')), 'onInput', { value: 'My question' });
  fire(action(report(), 'report-back'));
  fire(one(report(), byAttr('data-report-kind', 'question')));
  fire(action(report(), 'report-next'));
  expect(one(report(), byAttr('id', 'report-title')).props['value']).toBe('My question');
  expect(text(action(report(), 'report-open'))).toContain('forum');
});

it('refuses invalid material edits without losing the saved version', () => {
  const { id: _id, version: _version, ...fields } = base;
  const result = createMaterial({ ...fields, name: 'My sample' });
  if ('error' in result) throw new Error(result.error);
  const { id } = result;
  expect(material(id)).toMatchObject({ name: 'My sample', version: 1 });
  expect(updateMaterial(id, { ...fields, name: '' })).toEqual(expect.any(String));
  expect(material(id)).toMatchObject({ name: 'My sample', version: 1 });
  expect(updateMaterial(id, { ...fields, name: 'Revised' })).toBeNull();
  expect(material(id)).toMatchObject({ name: 'Revised', version: 2 });
  expect(deleteMaterial(id)).toBe(true);
  expect(material(id)).toBeNull();
});

it('keeps copy edits separate from a built-in and refuses to delete the original', () => {
  const count = myMaterialCount.value;
  const id = forkMaterial(base.id)!;
  expect(myMaterialCount.value).toBe(count + 1);
  expect(editMyMaterial(id, 'name', 'Private stock')).toBeNull();
  expect(material(id)?.name).toBe('Private stock');
  expect(deleteMaterial(base.id)).toBe(false);
  expect(material(base.id)).toEqual(base);
  expect(deleteMaterial(id)).toBe(true);
  expect(myMaterialCount.value).toBe(count);
});

it('selects the new copy, edits it by ID and requires confirmation to delete it', () => {
  const select = vi.fn<(id: string) => void>();
  const edit = vi.fn();
  let id = base.id;
  const draw = replay(() => root(MaterialInspector({ view: materialView(id)!, onEdit: edit, onSelect: select })));
  expect(all(draw(), byAttr('data-action', 'ask-delete'))).toHaveLength(0);
  fire(action(draw(), 'fork-material'));
  expect(select).toHaveBeenCalledOnce();
  id = select.mock.calls[0]![0];
  expect(id).not.toBe(base.id);
  fire(action(draw(), 'edit-material'));
  expect(edit).toHaveBeenCalledWith(id);
  fire(action(draw(), 'ask-delete'));
  fire(action(draw(), 'cancel-delete'));
  expect(material(id)).not.toBeNull();
  fire(action(draw(), 'ask-delete'));
  fire(action(draw(), 'delete-material'));
  expect(material(id)).toBeNull();
});

it.each(['0', '2,5', '−5', '5 mm'])('brings "%s", which is no number greater than zero, to the user and keeps the material editor open', (value) => {
  const save = vi.fn();
  const close = vi.fn();
  const draw = replay(() => root(MaterialForm({ initial: null, onClose: close, onSave: save })));
  const focus = vi.fn();
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => callback());
  const invalid = { value, focus,
    labels: [{ querySelector: () => ({ textContent: 'Density' }) }] };
  const form = one(draw(), byAttr('data-region', 'material-form'));
  expect(form.props['noValidate']).toBe(true);
  fire(form, 'onSubmit', { querySelectorAll: () => [invalid] });
  expect(all(draw(), byAttr('role', 'alert')).map(text)).toContain('Density: enter a number greater than zero or clear the field.');
  expect(focus).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  fire(action(draw(), 'cancel-material'));
  expect(close).toHaveBeenCalledOnce();
});

it('a drawing keeps its scale and height when the new text is no number', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect x="0" y="0" width="300" height="200"/></svg>';
  const file = { id: 'f1', name: 'plate.svg', role: 'drawing', size: svg.length, hash: 'a'.repeat(64) } as unknown as ImportRequest['file'];
  // The drawing is read by an effect, which stays off here: its answer is the second state.
  hooks.values = [];
  hooks.values[1] = checkDrawing(file, svg);
  const draw = replay(() => {
    let el: El | undefined;
    renderToString(h(() => { el = root(DrawingImport({ request: { file, role: 'fixture' }, onDone: vi.fn() })); return null; }, null));
    return el!;
  });
  const enter = (name: string, value: string) => { fire(one(draw(), byAttr('data-import', name)), 'onChange', { value }); };
  const shown = () => [text(one(draw(), byAttr('data-import', 'size'))), one(draw(), byAttr('data-import', 'height')).props['defaultValue']];
  for (const typed of ['2,5', '−5', '']) { enter('scale', typed); enter('height', typed); }
  expect(shown()).toEqual(['300 × 200 mm', '12']);
  enter('scale', '2.5');
  enter('height', '15.5');
  expect(shown()).toEqual(['750 × 500 mm', '15.5']);
});

const backup = replay(() => root(LibraryBackup({ live: false, active: true })));
async function choose(contents: string) {
  const field = { files: [{ text: async () => contents }], value: 'backup.json' };
  fire(one(backup(), byAttr('type', 'file')), 'onChange', field);
  await Promise.resolve();
  expect(field.value).toBe('');
}
const file = exportLibrary({ machines: [], tools: [], forks: [], materials: [{ ...base, id: 'mine.sample' }] });

it('reviews the backup without writing and lets the user cancel', async () => {
  await choose(file);
  expect(text(backup())).toContain('1 new');
  expect(material('mine.sample')).toBeNull();
  fire(button(backup(), 'Cancel'));
  expect(text(backup())).not.toContain('Review library import');
  expect(material('mine.sample')).toBeNull();
});

it('requires fresh review after an intervening library change', async () => {
  await choose(file);
  const copy = forkMaterial(base.id)!;
  fire(button(backup(), 'Import 1 item'));
  expect(text(backup())).toContain('The library changed');
  expect(material(copy)).not.toBeNull();
  expect(material('mine.sample')).toBeNull();
});

it('can retry the file chooser after invalid JSON', async () => {
  await choose('{');
  expect(text(one(backup(), byAttr('role', 'status')))).not.toBe('');
  await choose(file);
  expect(text(backup())).toContain('Review library import');
  expect(text(one(backup(), byAttr('role', 'status')))).toBe('');
});

it('explains an empty library export without downloading or dating a backup', () => {
  const click = vi.fn();
  vi.stubGlobal('document', { createElement: () => ({ click }) });
  fire(button(backup(), 'Export library'));
  expect(click).not.toHaveBeenCalled();
  expect(lastExport('library', 'browser')).toBeNull();
  expect(text(backup())).toContain('Never exported');
  expect(text(backup())).toContain('Nothing to back up yet. Starter tools are built in.');
});

it('lets a stale tab download its own work without marking the browser library backed up', () => {
  forkMaterial(base.id);
  const click = vi.fn(), setItem = vi.fn();
  vi.stubGlobal('document', { createElement: () => ({ click }) });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => k === 'run.ws.materials.v2' ? JSON.stringify({ v: 1, value: [] }) : null,
    setItem,
  });
  fire(button(backup(), 'Export library'));
  expect(click).toHaveBeenCalledOnce();
  expect(setItem).not.toHaveBeenCalled();
  expect(text(backup())).toContain('Only this tab was exported.');
});

it('keeps whole-file consent tied to the reviewed file when a pending preview finishes', async () => {
  const { currentFile } = await import('../src/workspace/fileBridge.ts');
  const original = currentFile.peek();
  try {
    currentFile.value = { name: 'reviewed.nc', bytes: new TextEncoder().encode('G0 X1') };
    openReport({ origin: 'line', kind: 'question', line: 1 });
    fire(one(report(), byAttr('data-report', 'scope-whole')), 'onChange');
    fire(action(report(), 'consent-whole'));
    currentFile.value = { name: 'other.nc', bytes: new TextEncoder().encode('G0 X2') };
    expect(text(one(report(), byAttr('data-report', 'file-name')))).toBe('reviewed.nc');
    expect(one(report(), byAttr('data-report', 'scope-whole')).props['checked']).toBe(true);
  } finally { currentFile.value = original; }
});
