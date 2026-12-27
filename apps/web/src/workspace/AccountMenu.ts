/**
 * The account menu in the top bar: who is signed in, where the data lives, and the way in or out. It reads the same
 * account state as the Preferences panel (live/account.ts) and decides nothing about the machine: Pause, Stop job
 * and the other stop controls never depend on it (D1). Sign-in is a plain link to `/auth/login`; sign-out is
 * refused while a machine is connected (T-S58), and the button says why instead of hiding.
 */
import { browserWorkReady, openBrowserWork } from './cloud/browserWork.ts';
import { librarySyncView } from './cloud/librarySync.ts';
import { setupView } from './cloud/setupSync.ts';
import { LOCAL_STORAGE_NOTE, supportsAccountSync } from './cloud/syncHost.ts';
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { Icon } from './icons.ts';
import { ManageSessions } from '../live/ManageSessions.ts';
import { accountState, SIGN_OUT_WHILE_LIVE, signInHref, signOut, type AccountState } from '../live/account.ts';
import { SIGN_OUT_SCOPE } from '../live/accountNotice.ts';
import { openReport } from '../report/state.ts';
import { liveNow } from './liveNow.ts';
import type { WorkspaceModel } from './model.ts';

export interface AccountMenuProps {
  /** The workspace model, to refuse signing in or out while a machine is connected (any LIVE state). */
  readonly model: WorkspaceModel | null;
}

/** The menu's props from the shell's optional model, kept out of the shell so its complexity does not grow. */
export const accountMenuProps = (model?: WorkspaceModel): AccountMenuProps => ({ model: model ?? null });

export const SIGN_IN_WHILE_LIVE = 'Disconnect the machine before signing in.';
export const NOT_OFFERED = 'Sign-in is unavailable on this site. Accounts are invite-only for now.';
/** The signed-in user's GitHub picture, served same-origin by the run Worker (avatarRoute.ts); the page never talks to GitHub. */
export const AVATAR_SRC = '/api/avatar';

/** The round avatar: the cloud icon, and when signed in the picture over it; a failed picture hides itself and leaves the icon. */
function avatar(state: AccountState, size: 32 | 40): ComponentChild {
  return h(
    'span',
    { class: size === 40 ? 'avatar large' : 'avatar', 'aria-hidden': 'true' },
    Icon('cloud', size === 40 ? 18 : 16),
    state.status === 'signed-in'
      ? h('img', { class: 'avatar-image', src: AVATAR_SRC, alt: '', width: size, height: size, decoding: 'async', referrerpolicy: 'no-referrer', onError: (e: Event) => { (e.currentTarget as HTMLImageElement).hidden = true; } })
      : null,
  );
}

export interface AccountSummary { readonly head: string; readonly note: string; readonly sync: 'account' | 'local' | 'paused' | 'offline'; readonly label?: string }

function syncSummary(head: string): AccountSummary {
  const view = librarySyncView.value;
  if (view.unavailable === 401) return { head, sync: 'offline', label: 'Sign in again', note: 'Your session expired.' };
  if (view.unavailable === 503) return { head, sync: 'offline', label: 'Account sync is unavailable', note: 'Reload Run when the service returns.' };
  if (view.status === 'quota') return { head, sync: 'offline', label: 'Account storage is full', note: 'Some changes could not be saved.' };
  if (view.status === 'refused') return { head, sync: 'offline', label: 'Upload failed', note: 'Check the project files and try again.' };
  if (view.status === 'retry') return { head, sync: 'paused', label: 'Waiting to retry', note: 'Run will try to sync again.' };
  if (view.status === 'saving') return { head, sync: 'paused', label: 'Saving changes', note: 'Keep this tab open until sync finishes.' };
  if (view.mode === 'local' || !setupView.value.refreshed) return { head, sync: 'paused', label: 'Checking account sync', note: 'Run is checking your account records.' };
  if (view.browserOnly) return { head, sync: 'local', label: 'Some work is only in this browser', note: 'Review browser items before switching devices.' };
  return { head, sync: 'account', note: 'Your synced changes are saved to your account.' };
}

/** The one-line summary for the button's accessible name and the menu head. */
export function accountSummary(state: AccountState): AccountSummary {
  if (state.status === 'signed-in') {
    const head = `Signed in as ${state.display ?? 'your Synthetos account'}`;
    return supportsAccountSync()
      ? syncSummary(head)
      : { head, note: LOCAL_STORAGE_NOTE, sync: 'local' };
  }
  if (state.status === 'checking') return { head: 'Checking your account…', note: 'Changes are kept in this browser.', sync: 'local' };
  return { head: 'Not signed in', note: 'Changes are kept in this browser.', sync: 'local' };
}

export interface AccountMenuViewProps {
  readonly state: AccountState;
  readonly open: boolean;
  /** A machine is connected: signing in or out is refused. */
  readonly live: boolean;
  readonly onToggle: () => void;
  readonly onSignOut: () => void;
  readonly onReport: () => void;
}

function entry(p: AccountMenuViewProps): ComponentChild {
  if (p.state.status === 'signed-in') {
    return h('button', { type: 'button', class: 'menu-item', role: 'menuitem', 'data-action': 'sign-out', disabled: p.live, title: p.live ? SIGN_OUT_WHILE_LIVE : undefined, onClick: p.onSignOut }, Icon('cloud', 15), 'Sign out of Run');
  }
  if (!p.state.signIn) return h('p', { class: 'menu-foot', 'data-account': 'not-offered' }, NOT_OFFERED);
  if (p.live) return h('button', { type: 'button', class: 'menu-item', role: 'menuitem', 'data-action': 'sign-in', disabled: true, title: SIGN_IN_WHILE_LIVE }, Icon('cloud', 15), 'Sign in');
  return h('a', { class: 'menu-item', role: 'menuitem', href: signInHref(typeof location === 'undefined' ? '/' : location.pathname), 'data-action': 'sign-in' }, Icon('cloud', 15), 'Sign in');
}

function syncRow({ sync, label }: AccountSummary): ComponentChild {
  if (label) return h('div', { class: 'sync-row', 'data-sync': sync }, h('strong', null, label));
  const account = sync === 'account';
  return h('div', { class: 'sync-row', 'data-sync': sync }, h('div', null, h('strong', null, account ? 'Saved to your account' : 'Saved in this browser'), h('small', null, account ? 'This browser keeps a copy and syncs it.' : 'Machines, tools and materials stay on this computer.')));
}

/** The menu without its own state: the shell's wrapper below owns open/closed. */
export function AccountMenuView(p: AccountMenuViewProps): ComponentChild {
  const summary = accountSummary(p.state);
  const accessible = [summary.head, summary.label, summary.note].filter(Boolean).join('. ');
  return h(
    'div',
    { class: 'account' },
    h(
      'button',
      { type: 'button', class: 'account-button', 'aria-haspopup': 'true', 'aria-expanded': p.open ? 'true' : 'false', 'aria-controls': 'account-menu', 'aria-label': `Account: ${accessible}`, onClick: p.onToggle },
      avatar(p.state, 32),
      h('span', { class: 'sync-badge', 'data-sync': summary.sync, 'aria-hidden': 'true' }),
    ),
    p.open
      ? h(
          'div',
          { class: 'account-menu', id: 'account-menu', role: 'menu' },
          h('div', { class: 'account-id', 'data-account': p.state.status }, avatar(p.state, 40), h('div', null, h('strong', null, h('bdi', null, summary.head)), h('small', null, summary.note))),
          syncRow(summary),
          p.state.status === 'signed-in' && supportsAccountSync() ? h('button', { disabled: !browserWorkReady.value, class: 'menu-item', type: 'button', role: 'menuitem',
            onClick: () => { p.onToggle(); void openBrowserWork(); } }, Icon('projects', 15), 'Work in this browser') : null,
          p.state.status === 'signed-in' ? h(ManageSessions, { live: p.live, menu: true }) : null,
          entry(p),
          p.state.status === 'signed-in' ? h('p', { class: 'menu-foot' }, SIGN_OUT_SCOPE) : null,
          h('button', { type: 'button', class: 'menu-item', role: 'menuitem', 'data-action': 'report-problem', onClick: p.onReport }, Icon('flag', 15), 'Report a problem'),
          p.state.message === null ? null : h('p', { class: 'menu-foot', role: 'alert' }, p.state.message),
        )
      : null,
  );
}

export function AccountMenu(props: AccountMenuProps): ComponentChild {
  const [open, setOpen] = useState(false);
  const isLive = (): boolean => liveNow(props.model);
  return h(AccountMenuView, {
    state: accountState.value,
    open,
    live: isLive(),
    onToggle: () => setOpen((v) => !v),
    onSignOut: () => { void signOut(isLive).then(ok => { if (ok) setOpen(false); }); },
    onReport: () => { setOpen(false); openReport({ origin: 'menu' }); },
  });
}
