import { byAttr, one, root, text } from './tree.ts';
import { LibrarySyncNotice } from '../src/workspace/cloud/SyncNotice.tsx';
import { afterEach, expect, it, vi } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { EMPTY_SETUP_RECORD } from '@synthetos/library';
import { accountState, CHECKING } from '../src/live/account.ts';
import { SetupWizard } from '../src/wizard/SetupWizard.tsx';
import { AccountMenuView } from '../src/workspace/AccountMenu.tsx';
import { emptyCache, saveCache } from '../src/workspace/cloud/cloudCache.ts';
import { librarySyncView, startLibrarySync } from '../src/workspace/cloud/librarySync.ts';
import { setupView } from '../src/workspace/cloud/setupSync.ts';
import { enqueue } from '../src/workspace/cloud/syncQueue.ts';
import { api, machine, memory, project, record } from './syncFixtures.ts';

vi.mock('../src/workspace/dialogs/useDialogDismiss.ts', () => ({ useDialogDismiss: () => ({ ref: { current: null } }) }));
let stop: (() => void) | undefined;
const initial = setupView.peek();
afterEach(() => {
  stop?.();
  setupView.value = initial;
  accountState.value = CHECKING;
  vi.unstubAllGlobals();
});

function pending() {
  vi.stubGlobal('location', { hostname: 'localhost', origin: 'https://localhost', pathname: '/' });
  const storage = memory();
  const cache = emptyCache();
  enqueue(cache, 'project', 'project.one', project());
  enqueue(cache, 'project', 'project.two', { ...project('project.two'), name: 'Panel' });
  saveCache(storage, 'alice', cache);
  const sync = startLibrarySync({ subject: 'alice', display: '@alice', storage, allowed: () => false, client: api(), setTimeout: vi.fn(), clearTimeout: vi.fn() });
  stop = sync.stop;
  accountState.value = { status: 'signed-in', display: '@alice', signIn: true, message: null };
  setupView.value = { account: true, refreshed: true, machines: 0, record: { ...EMPTY_SETUP_RECORD, step: 7 } };
  return sync;
}

it('names queued projects in the account menu only during their account lifetime', () => {
  const sync = pending();
  const menu = () => renderToString(h(AccountMenuView, { state: accountState.value, live: false, open: true, onToggle: vi.fn(), onSignOut: vi.fn(), onReport: vi.fn() }));
  expect(menu()).toContain('Plate');
  expect(menu()).toContain('Panel');
  sync.stop();
  expect(menu()).not.toContain('Plate');
});

it('does not claim completion or suggest running an absent project while sync retries', () => {
  pending();
  librarySyncView.value = { ...librarySyncView.peek(), status: 'retry' };
  const html = renderToString(h(SetupWizard, { model: null, onView: vi.fn() }));
  expect(html).not.toContain('You are set');
  expect(html).toContain('Waiting to retry');
  expect(html).not.toContain('Place the job');
});

it('lets the user cancel before signing out with unsynced projects', () => {
  pending();
  const onSignOut = vi.fn();
  const menu = root(h(AccountMenuView, { state: accountState.value, live: false, open: true, onToggle: vi.fn(), onSignOut, onReport: vi.fn() }));
  const click = (action: string) => (one(menu, byAttr('data-action', action)).props['onClick'] as () => void)();
  click('sign-out');
  expect(onSignOut).not.toHaveBeenCalled();
  const warning = () => root(h(LibrarySyncNotice, null));
  expect(text(warning())).toContain('Plate');
  (one(warning(), byAttr('data-action', 'cancel-sign-out')).props['onClick'] as () => void)();
  expect(onSignOut).not.toHaveBeenCalled();
  click('sign-out');
  (one(warning(), byAttr('data-action', 'confirm-sign-out')).props['onClick'] as () => void)();
  expect(onSignOut).toHaveBeenCalledOnce();
});

it('keeps Try again in the account menu after a quota dismissal', () => {
  pending();
  librarySyncView.value = { ...librarySyncView.peek(), status: 'quota', notice: null };
  const menu = root(h(AccountMenuView, { state: accountState.value, live: false, open: true, onToggle: vi.fn(), onSignOut: vi.fn(), onReport: vi.fn() }));
  expect(text(menu)).toContain('Try again');
});

it.each(['edit', 'delete'])('asks before signing out with only an unsynced machine %s', action => {
  vi.stubGlobal('location', { hostname: 'localhost', origin: 'https://localhost', pathname: '/' });
  const storage = memory();
  const cache = emptyCache();
  cache.records = [record('machine', machine)];
  enqueue(cache, 'machine', machine.id, action === 'edit' ? machine : null);
  saveCache(storage, 'alice', cache);
  stop = startLibrarySync({ subject: 'alice', display: '@alice', storage, allowed: () => false, client: api(), setTimeout: vi.fn(), clearTimeout: vi.fn() }).stop;
  accountState.value = { status: 'signed-in', display: '@alice', signIn: true, message: null };
  const onSignOut = vi.fn();
  const menu = root(h(AccountMenuView, { state: accountState.value, live: false, open: true, onToggle: vi.fn(), onSignOut, onReport: vi.fn() }));
  (one(menu, byAttr('data-action', 'sign-out')).props['onClick'] as () => void)();
  expect(onSignOut).not.toHaveBeenCalled();
  const warning = root(h(LibrarySyncNotice, null));
  expect(text(warning)).toContain(machine.name);
  expect(text(warning)).toContain('Signing out pauses uploads.');
  (one(warning, byAttr('data-action', 'cancel-sign-out')).props['onClick'] as () => void)();
  expect(onSignOut).not.toHaveBeenCalled();
});
