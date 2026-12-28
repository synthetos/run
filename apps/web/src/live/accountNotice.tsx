/** Account guidance for Connect, Preferences and the workspace menu. */
import { h, type ComponentChild } from 'preact';

export const SIGN_OUT_SCOPE = 'You may still be signed in to Synthetos Accounts. You can choose “Sign out everywhere” there.';
export const ACCOUNT_TITLE = 'Connecting needs a Synthetos account';
export const ACCOUNT_TEXT = 'Sign-in is unavailable on this site. Accounts are invite-only for now.';
const SIGN_IN_TEXT = 'Sign in with your GitHub account to connect. Accounts are invite-only for now.';

/** The host supplies a link only where it offers sign-in. Keep the wiring guide available on every host. */
export function AccountNotice({ signInHref = null }: { readonly signInHref?: string | null } = {}): ComponentChild {
  return h(
    'div',
    { class: 'account-notice', 'data-account': 'coming-soon' },
    h('p', { role: 'alert' }, signInHref === null ? ACCOUNT_TEXT : SIGN_IN_TEXT),
    signInHref === null ? null : h('p', { class: 'fine', 'data-account': 'beta-sign-in' }, h('a', { href: signInHref, 'data-action': 'sign-in' }, 'Sign in')),
    h('p', null, 'Read the ', h('a', { href: '/wiring/', target: '_blank', rel: 'noopener', 'data-account': 'wiring' }, 'wiring guide'), ' for your board (opens in a new tab).'),
  );
}
