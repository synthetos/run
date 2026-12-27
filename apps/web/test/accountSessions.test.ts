import { h } from 'preact';
import { expect, it } from 'vitest';
import { AccountPanel } from '../src/live/AccountPanel.tsx';
import { CHECKING, type AccountState } from '../src/live/account.ts';
import { AccountMenuView } from '../src/workspace/AccountMenu.tsx';
import { all, byAttr, root, text } from './tree.ts';

const signedIn: AccountState = { status: 'signed-in', display: '@alice', signIn: true, message: null };
const noop = () => {};
const views = {
  menu: (state: AccountState, live: boolean) => root(h(AccountMenuView, { state, live, open: true, onToggle: noop, onSignOut: noop, onReport: noop })),
  panel: (state: AccountState, live: boolean) => root(h(AccountPanel, { state, live, onSignOut: noop })),
};

for (const [name, view] of Object.entries(views)) {
  const actions = (state: AccountState, live = false) => all(view(state, live), byAttr('data-action', 'manage-sessions'));
  it(`opens Manage sessions in the same tab from the signed-in ${name}`, () => {
    const links = actions(signedIn);
    expect(links).toHaveLength(1);
    const link = links[0]!;
    expect(link.tag).toBe('a');
    expect(text(link)).toBe('Manage sessions');
    expect(link.props['href']).toBe('/auth/sessions');
    expect(link.props['target']).toBeUndefined();
    expect(link.props['role']).toBeUndefined();
  });

  it(`keeps the ${name} from navigating away during a live connection`, () => {
    const [action] = actions(signedIn, true);
    expect(action?.props['disabled']).toBe(true);
    expect(action?.props['href']).toBeUndefined();
    expect(action?.props['title']).toContain('Disconnect');
  });

  it(`omits session management from the ${name} without an account`, () => {
    expect(actions(CHECKING)).toEqual([]);
    expect(actions({ ...CHECKING, status: 'signed-out', signIn: true })).toEqual([]);
    expect(actions({ ...CHECKING, status: 'unavailable' })).toEqual([]);
  });
}

it('groups account details and native actions without imposing a menu widget on the pending list', () => {
  const account = views.menu(signedIn, false);
  expect(all(account, byAttr('role', 'menuitem'))).toHaveLength(0);
  expect(all(account, byAttr('id', 'account-menu'))[0]?.props['role']).toBe('group');
});
