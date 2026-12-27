import { afterEach, expect, it, vi } from 'vitest';
import { SignInGateView } from '../src/gate/SignInGate.ts';
import { AccountMenuView } from '../src/workspace/AccountMenu.ts';
import { Welcome } from '../src/wizard/steps/Welcome.ts';
import { byAttr, one, root, text } from './tree.ts';

afterEach(() => { vi.unstubAllGlobals(); });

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
  const menu = root(AccountMenuView({
    state: { status: 'signed-in', display: 'Pat', signIn: true, message: null },
    open: true, live: false, onToggle: vi.fn(), onSignOut: vi.fn(), onReport: vi.fn(),
  }));
  const local = 'Run saves your work in this browser for now. Account sync is coming.';
  expect(text(gate)).toContain(sync ? 'in your Synthetos account' : local);
  expect(text(root(Welcome()))).toContain(sync ? 'saved to your account' : local);
  expect(text(menu).includes('Work in this browser')).toBe(sync);
  expect(text(menu)).toContain(sync ? 'Saved to your account' : local);
  expect(one(menu, byAttr('class', 'account-button')).props['aria-label']).toContain(sync ? 'saved to your account' : local);
  expect(one(menu, byAttr('class', 'sync-badge')).props['data-sync']).toBe(sync ? 'account' : 'local');
});
