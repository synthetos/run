import { afterEach, expect, it, vi } from 'vitest';
import { EMPTY_SETUP_RECORD } from '@synthetos/library';
import { accountState } from '../src/live/account.ts';
import { JobRow } from '../src/projects/projectJobs.tsx';
import { SetupWizard } from '../src/wizard/SetupWizard.tsx';
import { WizardFrame } from '../src/wizard/WizardFrame.tsx';
import { createDemo, openExisting } from '../src/wizard/createDemo.ts';
import { projectBusy, projectError } from '../src/wizard/steps/FirstProject.tsx';
import { setupView } from '../src/workspace/cloud/setupSync.ts';
import { newDraftJob } from '../src/workspace/jobModel.ts';
import { MaterialInspector } from '../src/workspace/views/MaterialInspector.tsx';
import { MaterialForm } from '../src/workspace/views/MaterialForm.tsx';
import { MaterialsView } from '../src/workspace/views/MaterialsView.tsx';
import { byAttr, one, root, rootUntil, text, type El } from './tree.ts';
import { project } from './syncFixtures.ts';

vi.mock('../src/wizard/createDemo.ts', () => ({ createDemo: vi.fn(), openExisting: vi.fn() }));

// Re-render the same component after each action without mounting browser effects.
const state = vi.hoisted(() => ({ index: 0, values: [] as unknown[] }));
vi.mock('preact/hooks', async original => ({
  ...await original<typeof import('preact/hooks')>(),
  useEffect: () => undefined,
  useState(initial: unknown) {
    const index = state.index++;
    if (!(index in state.values)) state.values[index] = initial;
    return [state.values[index], (v: unknown) => { state.values[index] = v; }];
  },
}));

const initialSetup = setupView.peek();
const initialAccount = accountState.peek();
afterEach(() => {
  state.index = 0;
  state.values = [];
  accountState.value = initialAccount;
  setupView.value = initialSetup;
  projectError.value = null;
  projectBusy.value = false;
  vi.unstubAllGlobals();
});

it('resumes a partially created demo by id and shows a retry error without creating a duplicate', async () => {
  vi.stubGlobal('location', { origin: 'https://run.synthetos.com', pathname: '/' });
  accountState.value = { status: 'signed-in', signIn: true, display: '@owner', message: null };
  setupView.value = {
    account: true, refreshed: true, machines: 1,
    record: { ...EMPTY_SETUP_RECORD, step: 6, projectId: 'demo-1' },
  };
  vi.mocked(openExisting).mockResolvedValue({ ok: false, projectId: null, name: '', reason: 'File unavailable' });
  const render = () => rootUntil(SetupWizard({ model: null, onView: vi.fn() }), [WizardFrame]);
  const primary = render().props['primary'] as { onClick: () => void };
  primary.onClick();
  expect(render().props['primary']).toMatchObject({ disabled: true });
  await vi.waitFor(() => expect(projectBusy.value).toBe(false));
  expect(openExisting).toHaveBeenCalledWith('demo-1');
  expect(createDemo).not.toHaveBeenCalled();
  expect(render().props['primary']).toMatchObject({ disabled: false });
  expect(render().props['children']).toMatchObject({ props: { error: 'File unavailable' } });
});

it('requires the linked file id even if a project holds a replacement of the same name', () => {
  const p = project();
  const file = { projectId: p.id, fileId: 'original', name: 'plate.nc', hash: 'abc', size: 6 };
  const job = { ...newDraftJob(), file };
  const row = (id: string) => root(JobRow({
    project: { ...p, files: [{ ...file, id, role: 'gcode', note: '', addedAt: p.createdAt }] },
    job, onView: vi.fn(),
  }));
  const open = (el: El) => one(el, byAttr('data-action', 'project-open-job'));
  expect(text(row('replacement'))).toContain('plate.nc (file removed)');
  expect(open(row('replacement')).props['disabled']).toBe(true);
  expect(text(open(row('original')))).toBe('Open job');
  expect(open(row('original')).props['disabled']).toBe(false);
});

it('shows guidance for an empty Mine list and keeps that filter after cancelling New material', () => {
  const render = () => {
    state.index = 0;
    return rootUntil(MaterialsView(), [MaterialInspector, MaterialForm]);
  };
  const click = (el: El) => (el.props['onClick'] as () => void)();
  click(one(render(), e => e.tag === 'button' && text(e) === 'Mine (0)'));
  expect(text(render())).toContain('Choose New material');
  click(one(render(), byAttr('data-action', 'new-material')));
  const form = one(render(), e => e.tag === MaterialForm.name);
  expect(form.props['initial']).toBeNull();
  (form.props['onClose'] as () => void)();
  expect(text(render())).toContain('Choose New material');
  expect(one(render(), e => e.tag === 'button' && text(e) === 'Mine (0)').props['aria-pressed']).toBe('true');
});
