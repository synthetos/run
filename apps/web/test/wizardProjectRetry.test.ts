import { afterEach, expect, it, vi } from 'vitest';
import { accountState, CHECKING } from '../src/live/account.ts';
import { SetupWizard } from '../src/wizard/SetupWizard.tsx';
import { createDemo, createNamed, openExisting } from '../src/wizard/createDemo.ts';
import { projectBusy, projectChoice, projectName, projectError } from '../src/wizard/steps/FirstProject.tsx';
import { projectsState } from '../src/projects/store.ts';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { connectSetup, saveSetup, setupView } from '../src/workspace/cloud/setupSync.ts';
import { zipFixture } from './zipFixtures.ts';
import { byAttr, one, root, text } from './tree.ts';

vi.mock('preact/hooks', async original => ({
  ...await original<typeof import('preact/hooks')>(),
  useEffect: () => undefined,
}));
vi.mock('../src/wizard/createDemo.ts', () => ({ openExisting: vi.fn(), createDemo: vi.fn(), createNamed: vi.fn() }));

const initial = projectsState.peek();
let stop: () => void;
afterEach(() => {
  stop();
  accountState.value = CHECKING;
  projectsState.value = initial;
  projectError.value = null;
  projectChoice.value = 'demo';
  projectName.value = '';
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function resume(id: string) {
  vi.stubGlobal('location', { origin: 'https://run.synthetos.com', pathname: '/' });
  accountState.value = { status: 'signed-in', signIn: true, display: '@sample', message: null };
  const link = connectSetup(emptyCache(), { persist: () => true, change: vi.fn() });
  stop = link.stop;
  link.refreshed();
  saveSetup({ step: 6, projectId: id });
}
const view = () => root(SetupWizard({ model: null, onView: vi.fn() }));
function click(action: string) {
  (one(view(), byAttr('data-action', action)).props['onClick'] as () => void)();
}

it('reuses the named project when going back and accepting the same name', async () => {
  const { p } = await zipFixture();
  resume(p.id);
  projectsState.value = { ...initial, list: [{ ...p, files: [] }], loaded: true };
  saveSetup({ done: [6] });
  projectChoice.value = 'new';
  projectName.value = p.name;
  click('wizard-next');
  await vi.waitFor(() => expect(projectBusy.value).toBe(false));
  expect(createNamed).not.toHaveBeenCalled();
  expect(setupView.value.record).toMatchObject({ step: 7, projectId: p.id });
});

it('finishes setup when the Materials topic opens the library', () => {
  resume('project');
  saveSetup({ step: 7 });
  const onView = vi.fn();
  const done = root(SetupWizard({ model: null, onView }));
  (one(done, byAttr('data-topic-go', 'materials-feeds')).props.onClick as () => void)();
  expect(onView).toHaveBeenCalledExactlyOnceWith('materials');
  expect(setupView.peek().record?.dismissed).toBe(true);
  expect(setupView.peek().record?.done).toContain(7);
});

it('clears a deleted demo id and creates a replacement only after an explicit retry', async () => {
  resume('removed');
  vi.mocked(openExisting).mockResolvedValue({ ok: false, projectId: null, name: '', reason: 'That project no longer exists.' });
  vi.mocked(createDemo).mockResolvedValue({ ok: true, projectId: 'new', name: 'Plate', reason: null });
  click('wizard-next');
  await vi.waitFor(() => expect(projectBusy.value).toBe(false));
  expect(text(view())).toContain('no longer exists');
  expect(createDemo).not.toHaveBeenCalled();
  click('wizard-next');
  await vi.waitFor(() => expect(projectBusy.value).toBe(false));
  expect(createDemo).toHaveBeenCalledOnce();
  expect(setupView.value.record).toMatchObject({ step: 7, projectId: 'new' });
});

it('retains a refused demo for retry without reporting it open after Skip', async () => {
  const { p } = await zipFixture();
  resume(p.id);
  projectsState.value = { ...initial, list: [p], loaded: true };
  vi.mocked(openExisting).mockResolvedValue({ ok: false, projectId: p.id, name: p.name, reason: 'Could not open.' });
  click('wizard-next');
  await vi.waitFor(() => expect(projectBusy.value).toBe(false));
  expect(setupView.value.record?.projectId).toBe(p.id);
  click('wizard-skip');
  expect(text(view())).not.toContain('is open on the Job page');
  expect(text(view())).not.toContain('You are set');
  expect(createDemo).not.toHaveBeenCalled();
});
