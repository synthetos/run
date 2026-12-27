/**
 * The Account panel in Preferences (ROADMAP A1-06: "the UI shows the signed-in name, plus a logout control denied
 * while LIVE").
 *
 * - Signed in: "Signed in as @login" and Sign out. Sign out is refused while a machine is connected (T-S58); the
 *   button says why instead of hiding.
 * - Signed out where the host offers sign-in: a Sign in link (accounts admits only the D37 allowlist for now).
 * - Elsewhere (no sign-in here, or the read failed): one plain line.
 * Pause, Stop job and the other stop controls never depend on any of this (D1).
 */
import { h, type ComponentChild } from 'preact';
import { ManageSessions } from './ManageSessions.tsx';
import { SIGN_OUT_WHILE_LIVE, signInHref, type AccountState } from './account.ts';
import { SIGN_OUT_SCOPE } from './accountNotice.tsx';

export interface AccountPanelProps {
  readonly state: AccountState;
  /** A machine is connected (any LIVE state): sign-out is refused. */
  readonly live: boolean;
  readonly onSignOut: () => void;
}

export const ACCOUNT_HEAD = 'Account';
export const NOT_OFFERED = 'Sign-in is unavailable on this site. Accounts are invite-only for now.';
export const UNAVAILABLE = 'Run could not check your account. Check your connection and reload the page.';
export const SIGN_IN_WHILE_LIVE = 'Disconnect the machine before signing in.';
export const SIGNED_OUT = 'Sign in with your Synthetos account to connect a machine. Accounts are invite-only for now.';

export function AccountPanel({ state, live, onSignOut }: AccountPanelProps): ComponentChild {
  let body: ComponentChild;
  if (state.status === 'checking') body = h('p', { class: 'fine', role: 'status' }, 'Checking your account…');
  else if (state.status === 'signed-in') {
    body = [
      h('p', { 'data-account': 'signed-in' }, 'Signed in as ', h('strong', null, h('bdi', null, state.display ?? 'your Synthetos account')), '.'),
      h(ManageSessions, { live }),
      h(
        'button',
        { type: 'button', class: 'small', 'data-action': 'sign-out', disabled: live, title: live ? SIGN_OUT_WHILE_LIVE : undefined, onClick: onSignOut },
        'Sign out of Run',
      ),
      h('p', { class: 'fine' }, SIGN_OUT_SCOPE),
      live ? h('p', { class: 'fine', 'data-account': 'sign-out-refused' }, SIGN_OUT_WHILE_LIVE) : null,
    ];
  } else if (state.signIn) {
    body = [
      h('p', { 'data-account': 'signed-out' }, SIGNED_OUT),
      live
        ? h('button', { type: 'button', class: 'small', 'data-action': 'sign-in', disabled: true, title: SIGN_IN_WHILE_LIVE }, 'Sign in')
        : h('a', { class: 'button small', href: signInHref(typeof location === 'undefined' ? '/' : location.pathname), 'data-action': 'sign-in' }, 'Sign in'),
    ];
  } else body = h('p', { class: 'fine', 'data-account': state.status === 'unavailable' ? 'unavailable' : 'not-offered' }, state.status === 'unavailable' ? UNAVAILABLE : NOT_OFFERED);
  return h(
    'div',
    { class: 'panel', 'data-region': 'account' },
    h('div', { class: 'panel-head' }, h('h2', null, ACCOUNT_HEAD)),
    body,
    state.message === null ? null : h('p', { class: 'fine', role: 'alert' }, state.message),
  );
}
