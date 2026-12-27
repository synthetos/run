import { afterEach, expect, it, vi } from 'vitest';
import { SignInGateView } from '../src/gate/SignInGate.tsx';
import { AccountMenuView } from '../src/workspace/AccountMenu.tsx';
import { Welcome } from '../src/wizard/steps/Welcome.tsx';
import { byAttr, one, root, text } from './tree.ts';

import { librarySyncView, type SyncView } from '../src/workspace/cloud/librarySync.ts';
import { setupView } from '../src/workspace/cloud/setupSync.ts';

const original = librarySyncView.value;
const setup = setupView.value;
afterEach(() => { vi.unstubAllGlobals(); librarySyncView.value = original; setupView.value = setup; });

function menuFor(view: Partial<SyncView>, refreshed = true) {
  librarySyncView.value = { ...original, mode: 'account', ...view };
  setupView.value = { ...setup, account: true, refreshed };
  return root(AccountMenuView({
    state: { status: 'signed-in', display: 'Pat', signIn: true, message: null },
    open: true, live: false, onToggle: vi.fn(), onSignOut: vi.fn(), onReport: vi.fn(),
  }));
}

it.each([
  ['run.synthetos.com', false],
  ['other.example', false],
  ['staging.run.synthetos.com', true],
  ['localhost', true],
  ['127.0.0.1', true],
  ['[::1]', true],
] as const)('shows where work is saved on %s', (hostname, sync) => {
  vi.stubGlobal('location', { hostname });
  const gate = root(SignInGateView({ kind: 'sign-in', href: '/auth/login' }));
  const menu = menuFor({});
  const local = 'Run saves your work in this browser for now. Account sync is coming.';
  expect(text(gate)).toContain(sync ? 'in your Synthetos account' : local);
  expect(text(root(Welcome()))).toContain(sync ? 'saved to your account' : local);
  expect(text(menu).includes('Work in this browser')).toBe(sync);
  expect(text(menu)).toContain(sync ? 'Saved to your account' : local);
  expect(one(menu, byAttr('class', 'account-button')).props['aria-label']).toContain(sync ? 'Saved to your account' : local);
  expect(one(menu, byAttr('class', 'sync-badge')).props['data-sync']).toBe(sync ? 'account' : 'local');
});

it.each<[Partial<SyncView>, boolean, string]>([
  [{}, false, 'Checking account sync'],
  [{ mode: 'local' }, false, 'Checking account sync'],
  [{ status: 'saving' }, true, 'Saving changes'],
  [{ status: 'retry' }, true, 'Waiting to retry'],
  [{ status: 'quota' }, true, 'Account storage is full'],
  [{ status: 'refused' }, true, 'Upload failed'],
  [{ browserOnly: true }, true, 'Some work is only in this browser'],
  [{ mode: 'local', unavailable: 401 }, false, 'Sign in again'],
  [{ mode: 'local', unavailable: 503 }, false, 'Account sync is unavailable'],
])('reports %j in the menu, badge and accessible name', (view, refreshed, label) => {
  vi.stubGlobal('location', { hostname: 'staging.run.synthetos.com' });
  const menu = menuFor(view, refreshed);
  expect(text(menu)).not.toMatch(/saved to your account/i);
  expect(text(one(menu, byAttr('class', 'sync-row')))).toContain(label);
  expect(one(menu, byAttr('class', 'account-button')).props['aria-label']).toContain(label);
  expect(one(menu, byAttr('class', 'sync-badge')).props['data-sync']).not.toBe('account');
  expect(text(menu)).toContain('Work in this browser');
});
