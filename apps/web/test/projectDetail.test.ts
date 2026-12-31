import { executionLock } from '../src/workspace/fileBridge.ts';
import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { activateProjectStore, makeProjectStore, withProjects } from '../src/projects/browserStore.ts';
import { ProjectDetail } from '../src/projects/ProjectDetail.tsx';
import { FileRow } from '../src/projects/projectMedia.tsx';
import { SetupSection } from '../src/projects/projectSetupTab.tsx';
import { DescriptionSection, LinksSection } from '../src/projects/projectNotesTab.tsx';
import { DownloadProject } from '../src/projects/ProjectZipActions.tsx';
import { projectsState } from '../src/projects/store.ts';
import { Dismissable } from '../src/workspace/notes/Dismissable.tsx';
import { memoryRecordStore } from '../src/workspace/storage.ts';
import { all, byAttr, one, rootUntil, text, type El } from './tree.ts';

// Replay the same tree after each input. Keep nested editors with their own
// hooks outside the tree under test. No DOM effects or network are needed.
const hooks = vi.hoisted(() => ({ index: 0, values: [] as unknown[] }));
vi.mock('preact/hooks', async importOriginal => ({
  ...await importOriginal<typeof import('preact/hooks')>(),
  useRef: (current: unknown) => ({ current }),
  useEffect: () => undefined,
  useState(initial: unknown) {
    const slot = hooks.index++;
    if (!(slot in hooks.values)) hooks.values[slot] = initial;
    return [hooks.values[slot], (value: unknown) => { hooks.values[slot] = value; }];
  },
}));

const original = projectsState.peek();
afterEach(() => {
  activateProjectStore(null);
  projectsState.value = original;
  hooks.values = [];
});

function fire(el: El, event: string, fields: object = {}) {
  const handler = el.props[event] as (e: object) => void;
  handler({ preventDefault: vi.fn(), ...fields });
}
function click(tree: El, action: string) {
  fire(one(tree, byAttr('data-action', 'project-' + action)), 'onClick');
}
function input(el: El, value: string) {
  fire(el, 'onInput', { currentTarget: { value } });
}

async function fixture() {
  const records = memoryRecordStore();
  const store = makeProjectStore(records);
  const { id } = await store.create('Bracket');
  activateProjectStore(store);
  const onDeleted = vi.fn();
  function render(view: 'detail' | 'description' | 'links' = 'detail') {
    hooks.index = 0;
    const project = store.find(id)!;
    if (view === 'description') return rootUntil(DescriptionSection({ project }), [Dismissable]);
    if (view === 'links') return rootUntil(LinksSection({ project }), []);
    return rootUntil(ProjectDetail({ project, onView: vi.fn(), onDeleted }),
      [DescriptionSection, SetupSection, LinksSection, FileRow, DownloadProject]);
  }
  async function otherTab() {
    const next = makeProjectStore(records);
    await next.load();
    return next;
  }
  const reload = async () => (await otherTab()).find(id);
  return { render, reload, onDeleted, records, otherTab, id };
}

it('distinguishes duplicate G-code names without renaming the files', async () => {
  const { render, reload } = await fixture();
  const files = ['G0 X1', 'G0 X2'].map(line => new File([line], 'plate.nc'));
  fire(one(render(), byAttr('data-project', 'file-input')), 'onChange', { currentTarget: { files } });
  await vi.waitFor(() => expect(text(one(render(), byAttr('data-project', 'open-file')))).toContain('plate.nc (2)'));
  expect((await reload())?.files.map(f => f.name)).toEqual(['plate.nc', 'plate.nc']);
});

it('reports mixed file results, resets the picker and keeps only the accepted bytes on reload', async () => {
  const { render, reload, records } = await fixture();
  const large = Object.defineProperty(new File([], 'large.nc'), 'size', { value: 51 * 1024 * 1024 });
  const field = { value: 'part.nc', files: [new File(['G0 X1'], 'part.nc'), large] };
  fire(one(render(), byAttr('data-project', 'file-input')), 'onChange', { currentTarget: field });
  expect(field.value).toBe('');
  expect(one(render(), byAttr('data-project', 'file-input')).props['disabled']).toBe(true);
  await vi.waitFor(() => {
    const result = one(render(), byAttr('data-project', 'upload-result'));
    expect(result.props['role']).toBe('status');
    expect(text(result)).toContain('Added part.nc.');
    expect(text(result)).toContain('large.nc is 51 MB');
  });
  expect(one(render(), byAttr('data-project', 'file-input')).props['disabled']).toBe(false);
  const saved = await reload();
  expect(saved?.files.map(file => file.name)).toEqual(['part.nc']);
  const reopened = makeProjectStore(records);
  await reopened.load();
  expect(await (await reopened.blob(saved!.files[0]!.id))?.text()).toBe('G0 X1');
});

it('ignores an empty drop and accepts a later dropped document', async () => {
  const { render, reload } = await fixture();
  const zone = () => one(render(), byAttr('data-project', 'dropzone'));
  fire(zone(), 'onDragOver');
  expect(zone().props['class']).toContain('is-over');
  fire(zone(), 'onDrop', { dataTransfer: null });
  expect(zone().props['class']).not.toContain('is-over');
  expect(text(render())).toContain('Drop files here');
  fire(zone(), 'onDrop', { dataTransfer: { files: [new File(['notes'], 'notes.pdf')] } });
  await vi.waitFor(() => expect(text(render())).toContain('Added notes.pdf.'));
  expect((await reload())?.files[0]?.name).toBe('notes.pdf');
});

it('begins rename with the latest name and protects a draft from a later revision', async () => {
  const { render, reload, otherTab, id } = await fixture();
  render();
  await withProjects(s => s.rename(s.list[0]!.id, 'First'));
  click(render(), 'rename');
  const name = () => one(render(), byAttr('data-project', 'name-input'));
  expect(name().props['value']).toBe('First');
  input(name(), 'Second');
  await (await otherTab()).rename(id, 'Third');
  fire(one(render(), el => el.tag === 'form'), 'onSubmit');
  await vi.waitFor(() => expect(text(render())).toContain('changed'));
  expect(name().props['value']).toBe('Second');
  expect((await reload())?.name).toBe('Third');
});

it('shows the store error for a blank rename and lets the user correct it', async () => {
  const { render, reload } = await fixture();
  click(render(), 'rename');
  const name = () => one(render(), byAttr('data-project', 'name-input'));
  input(name(), '   ');
  fire(one(render(), el => el.tag === 'form'), 'onSubmit');
  await vi.waitFor(() => expect(text(render())).toContain('A project needs a name.'));
  expect((await reload())?.name).toBe('Bracket');
  input(name(), 'Plate');
  expect(text(render())).not.toContain('A project needs a name.');
});

it('discards a cancelled name and persists a submitted rename', async () => {
  const { render, reload } = await fixture();
  const name = () => one(render(), byAttr('data-project', 'name-input'));
  click(render(), 'rename');
  input(name(), 'Ignored');
  fire(one(render(), el => el.tag === 'form'), 'onKeyDown', { key: 'Escape' });
  expect(text(render())).not.toContain('Share to forum');
  expect(text(render())).toContain('0 files · 0 photos · changed');
  click(render(), 'rename');
  expect(name().props['value']).toBe('Bracket');
  input(name(), 'Discarded');
  click(render(), 'cancel-rename');
  click(render(), 'rename');
  expect(name().props['value']).toBe('Bracket');
  input(name(), 'Top plate');
  fire(one(render(), el => el.tag === 'form'), 'onSubmit');
  await vi.waitFor(() => expect(text(one(render(), byAttr('data-project', 'name')))).toBe('Top plate'));
  expect((await reload())?.name).toBe('Top plate');
});

it('keeps the project until deletion is confirmed and then leaves the detail view', async () => {
  const { render, reload, onDeleted } = await fixture();
  expect(all(render(), byAttr('data-action', 'project-delete'))).toHaveLength(0);
  fire(one(render(), byAttr('aria-label', 'Project menu')), 'onClick');
  click(render(), 'delete');
  click(render(), 'cancel-delete');
  expect(onDeleted).not.toHaveBeenCalled();
  expect((await reload())?.name).toBe('Bracket');
  expect(all(render(), byAttr('data-action', 'project-delete'))).toHaveLength(0);
  fire(one(render(), byAttr('aria-label', 'Project menu')), 'onClick');
  click(render(), 'delete');
  click(render(), 'confirm-delete');
  await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
  expect(await reload()).toBeNull();
});

it('restores saved notes when the next description edit is cancelled', async () => {
  const { render, reload } = await fixture();
  const notes = () => render('description');
  const editor = () => one(notes(), byAttr('data-project', 'description-input'));
  input(editor(), 'Cut two plates');
  click(notes(), 'save-description');
  await vi.waitFor(() => expect(text(notes())).toContain('Cut two plates'));
  click(notes(), 'edit-description');
  input(editor(), 'Discard this');
  click(notes(), 'cancel-description');
  click(notes(), 'edit-description');
  expect(editor().props['value']).toBe('Cut two plates');
  expect((await reload())?.description).toBe('Cut two plates');
});

it('keeps a refused link editable and clears the alert after correction', async () => {
  const { render, reload } = await fixture();
  const links = () => render('links');
  const address = () => one(links(), byAttr('aria-label', 'Link address'));
  const submit = () => fire(one(links(), el => el.tag === 'form'), 'onSubmit');
  input(one(links(), byAttr('aria-label', 'Link title')), 'Plan');
  input(address(), 'file:///plan');
  submit();
  await vi.waitFor(() => expect(text(one(links(), byAttr('role', 'alert')))).toContain('web addresses'));
  expect(address().props['value']).toBe('file:///plan');
  expect((await reload())?.links).toEqual([]);
  input(address(), 'https://example.com/plan');
  submit();
  await vi.waitFor(() => expect(address().props['value']).toBe(''));
  expect(text(links())).not.toContain('web addresses');
  expect((await reload())?.links).toMatchObject([{ title: 'Plan', url: 'https://example.com/plan' }]);
  click(links(), 'remove-link');
  await vi.waitFor(async () => expect((await reload())?.links).toEqual([]));
});

it('shows a storage failure without a success notice and allows a retry', async () => {
  const { render, reload, records } = await fixture();
  vi.spyOn(records, 'put').mockRejectedValueOnce(new Error('Storage full'));
  const drop = () => fire(one(render(), byAttr('data-project', 'dropzone')), 'onDrop',
    { dataTransfer: { files: [new File(['notes'], 'notes.pdf')] } });
  drop();
  const notice = () => text(one(render(), byAttr('data-project', 'upload-result')));
  await vi.waitFor(() => expect(notice()).toBe('Storage full'));
  expect((await reload())?.files).toEqual([]);
  drop();
  await vi.waitFor(() => expect(notice()).toBe('Added notes.pdf.'));
  expect((await reload())?.files).toHaveLength(1);
});

it('rejects oversized descriptions without losing the draft or truncating saved notes', async () => {
  const { render, reload } = await fixture();
  const notes = () => render('description');
  const editor = () => one(notes(), byAttr('data-project', 'description-input'));
  const draft = 'x'.repeat(20_001);
  input(editor(), draft);
  click(notes(), 'save-description');
  await vi.waitFor(() => expect(text(one(notes(), byAttr('role', 'alert')))).toContain('20,000'));
  expect(editor().props['value']).toBe(draft);
  expect((await reload())?.description).toBe('');
  input(editor(), draft.slice(1));
  click(notes(), 'save-description');
  await vi.waitFor(async () => expect((await reload())?.description).toBe(draft.slice(1)));
});

it('keeps notes editable after a failed write and reloads the current project on edit', async () => {
  const { render, reload, records } = await fixture();
  const notes = () => render('description');
  const editor = () => one(notes(), byAttr('data-project', 'description-input'));
  input(editor(), 'Keep this');
  vi.spyOn(records, 'put').mockRejectedValueOnce(new Error('Storage full'));
  click(notes(), 'save-description');
  await vi.waitFor(() => expect(text(one(notes(), byAttr('role', 'alert')))).toContain('save'));
  expect(editor().props['value']).toBe('Keep this');
  expect((await reload())?.description).toBe('');
  click(notes(), 'cancel-description');
  await withProjects(s => s.describe(s.list[0]!.id, 'New from sync'));
  click(notes(), 'edit-description');
  expect(editor().props['value']).toBe('New from sync');
});

it('does not overwrite a description changed while the editor was open', async () => {
  const { render, reload, otherTab, id } = await fixture();
  const notes = () => render('description');
  const editor = () => one(notes(), byAttr('data-project', 'description-input'));
  input(editor(), 'My pending change');
  await (await otherTab()).describe(id, 'Remote edit');
  click(notes(), 'save-description');
  await vi.waitFor(() => expect(text(one(notes(), byAttr('role', 'alert')))).toContain('changed'));
  expect(editor().props['value']).toBe('My pending change');
  expect((await reload())?.description).toBe('Remote edit');
});

it('keeps all four panels and the single picker mounted across keyboard and pointer selection', async () => {
  const { render } = await fixture();
  const tab = (id: string) => one(render(), byAttr('data-project-tab', id));
  const check = (active: string) => {
    const detail = render();
    expect(all(detail, byAttr('role', 'tabpanel'))).toHaveLength(4);
    expect(all(detail, byAttr('data-project', 'file-input'))).toHaveLength(1);
    expect(all(one(detail, byAttr('role', 'tablist')), byAttr('role', 'tab'))).toHaveLength(4);
    for (const id of ['overview', 'files', 'setup', 'notes']) {
      const button = tab(id);
      const panel = one(detail, byAttr('id', String(button.props['aria-controls'])));
      expect(panel.props['aria-labelledby']).toBe(button.props['id']);
      expect(panel.props['hidden']).toBe(id !== active);
      expect(all(panel, byAttr('data-project', 'file-input'))).toHaveLength(0);
      expect(button.props['aria-selected']).toBe(id === active);
      expect(button.props['tabIndex']).toBe(id === active ? 0 : -1);
    }
  };
  check('overview');
  click(render(), 'rename');
  input(one(render(), byAttr('data-project', 'name-input')), 'Unfinished');
  fire(tab('files'), 'onClick');
  check('files');
  fire(tab('files'), 'onKeyDown', { key: 'ArrowRight', currentTarget: {} });
  check('setup');
  fire(tab('setup'), 'onKeyDown', { key: 'End', currentTarget: {} });
  check('notes');
  fire(tab('notes'), 'onKeyDown', { key: 'ArrowRight', currentTarget: {} });
  check('overview');
  expect(one(render(), byAttr('data-project', 'name-input')).props['value']).toBe('Unfinished');
  fire(tab('overview'), 'onKeyDown', { key: 'ArrowLeft', currentTarget: {} });
  hooks.values = [];
  check('notes');
});
it.each(['plate.nc','drawing.svg'])('routes Overview drops of %s through the single picker', async filename => {
  const {render} = await fixture();
  const panel = () => one(render(), byAttr('id','project-panel-overview'));
  fire(one(panel(), byAttr('data-project','overview-drop')), 'onDrop',
    { dataTransfer: { files: [new File(['G0 X1'],filename)] } });
  await vi.waitFor(() => expect(text(render())).toContain('Added ' + filename));
  expect(panel().props['hidden']).toBe(filename !== 'plate.nc');
  if (filename === 'plate.nc') {
    expect(text(panel())).toContain('plate.nc');
    expect(all(render(),byAttr('data-project','open-file'))).toHaveLength(0);
  }
});

it('keeps saved notes readable in Simple and offers a role for Other files only', async () => {
  const { id } = await fixture();
  await withProjects(store => store.add(id, [new File(['part'], 'part.nc'), new File(['info'], 'info.pdf')]));
  const project = projectsState.peek().list[0]!;
  const row = (name: string) => {
    hooks.index = 0;
    const file = { ...project.files.find(f => f.name === name)!, note: 'Saved note' };
    return rootUntil(FileRow({ project, file, onView: vi.fn(), onImport: vi.fn() }), []);
  };
  const level = uiLevel.value.value;
  try {
    uiLevel.value.value = 'simple';
    expect(all(row('part.nc'), byAttr('data-project','file-role'))).toHaveLength(0);
    expect(all(row('part.nc'), byAttr('data-project','file-note'))).toHaveLength(0);
    expect(text(row('part.nc'))).toContain('Saved note');
    expect(all(row('info.pdf'), byAttr('data-project','file-role'))).toHaveLength(1);
    uiLevel.value.value = 'advanced';
    expect(all(row('part.nc'), byAttr('data-project','file-role'))).toHaveLength(1);
    expect(all(row('part.nc'), byAttr('data-project','file-note'))).toHaveLength(1);
  } finally { uiLevel.value.value = level; }
});
it('follows a synced description before the first key and hides Cancel until a draft exists', async () => {
  const {render, id} = await fixture();
  const notes = () => render('description');
  expect(one(notes(), byAttr('data-project', 'description-input')).props['value']).toBe('');
  expect(one(notes(), byAttr('data-action', 'project-save-description')).props['disabled']).toBe(true);
  expect(all(notes(), byAttr('data-action', 'project-cancel-description'))).toHaveLength(0);
  await withProjects(store => store.describe(id, 'Remote note'));
  expect(text(notes())).toContain('Remote note');
  click(notes(), 'edit-description');
  expect(one(notes(), byAttr('data-project', 'description-input')).props['value']).toBe('Remote note');
});

it('explains why choosing a file role cannot change the running job', async () => {
  const { id } = await fixture();
  await withProjects(store => store.add(id, [new File(['part'], 'part.nc')]));
  const project = projectsState.peek().list[0]!;
  const row = () => {
    hooks.index = 0;
    return rootUntil(FileRow({ project, file: project.files[0]!, onView: vi.fn(), onImport: vi.fn() }), []);
  };
  executionLock.value = 'Job running.';
  try {
    fire(one(row(), byAttr('data-use-as','gcode')), 'onClick');
    expect(text(row())).toContain('Job running. Stop the job to open another file.');
  } finally { executionLock.value = null; }
});
