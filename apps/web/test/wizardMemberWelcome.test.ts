import { afterEach, expect, it, vi } from 'vitest';
import { accountIdentity, accountState, CHECKING } from '../src/live/account.ts';
import { SetupWizard } from '../src/wizard/SetupWizard.tsx';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { connectSetup, saveSetup, setupView } from '../src/workspace/cloud/setupSync.ts';
import { all, byAttr, one, root, text } from './tree.ts';

vi.mock('preact/hooks', async original => ({
  ...await original<typeof import('preact/hooks')>(),
  useEffect: () => undefined,
}));

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  accountIdentity.value = null;
  accountState.value = CHECKING;
  vi.unstubAllGlobals();
});

function welcome(canConnect: boolean) {
  vi.stubGlobal('location', { origin: 'https://run.synthetos.com', pathname: '/' });
  accountIdentity.value = { subject: 'sample', display: '@sample', canConnect };
  accountState.value = { status: 'signed-in', signIn: true, display: '@sample', message: null };
  const link = connectSetup(emptyCache(), { persist: () => true, change: vi.fn() });
  stop = link.stop;
  link.refreshed();
  const onView = vi.fn();
  return { onView, page: root(SetupWizard({ model: null, onView })) };
}

it.each([['tools', 'My tools'], ['projects', 'Projects']])('lets a member leave Welcome for %s without completing setup', (view, label) => {
  const { onView, page } = welcome(false);
  expect(text(page)).toContain('Connecting a machine is open to testers for now.');
  const shortcut = one(page, el => el.tag === 'button' && text(el) === label);
  (shortcut.props['onClick'] as () => void)();
  expect(setupView.peek().record).toMatchObject({ dismissed: true, step: 1, done: [] });
  expect(onView).toHaveBeenCalledExactlyOnceWith(view);
});

it.each([2, 3, 4] as const)('does not ask a member to connect in step %s', step => {
  welcome(false);
  saveSetup({ step });
  const page = root(SetupWizard({ model: null, onView: vi.fn() }));
  expect(text(page)).not.toMatch(/connect once|Connect the machine|Connect your TinyG/);
});

it('keeps the regular machine setup path for testers', () => {
  const { page } = welcome(true);
  expect(text(page)).not.toContain('open to testers');
  expect(all(page, el => el.tag === 'button' && ['My tools', 'Projects'].includes(text(el)))).toHaveLength(0);
  expect(text(one(page, byAttr('data-action', 'wizard-next')))).toBe('Set up my machine');
});
