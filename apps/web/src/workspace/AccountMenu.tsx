/**
 * The account menu in the top bar: who is signed in, where the data lives, and the way in or out. It reads the same
 * account state as the Preferences panel (live/account.ts) and decides nothing about the machine: Pause, Stop job
 * and the other stop controls never depend on it (D1). Sign-in is a plain link to `/auth/login`; sign-out is
 * refused while a machine is connected (T-S58), and the button says why instead of hiding.
 */
import { browserWorkReady, openBrowserWork } from './cloud/browserWork.ts';
import { PendingNames, requestSignOut } from './cloud/PendingProjects.tsx';
import { librarySyncActions, librarySyncView } from './cloud/librarySync.ts';
import { setupView } from './cloud/setupSync.ts';
import { LOCAL_STORAGE_NOTE, supportsAccountSync } from './cloud/syncHost.ts';
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { belowStrip } from './ui.ts';
import { Icon } from './icons.ts';
import { ManageSessions } from '../live/ManageSessions.tsx';
import { accountState, SIGN_OUT_WHILE_LIVE, signInHref, signOut, type AccountState } from '../live/account.ts';
import { SIGN_OUT_SCOPE } from '../live/accountNotice.tsx';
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
const NO_SIGN_IN = 'Sign-in is unavailable on this site';
export const NOT_OFFERED = NO_SIGN_IN + '. Accounts are invite-only for now.';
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
  if (descriptionDrafts.value.size) return { head, sync: 'paused', note: 'Not saved to your account yet' };
  if (view.mode === 'local' || !setupView.value.refreshed) return { head, sync: 'paused', label: 'Checking account sync', note: '' };
  if (view.browserOnly) return { head, sync: 'local', label: 'Some work is only in this browser', note: 'Review browser items before switching devices.' };
  return { head, sync: 'account', note: 'Saved to your account' };
}

/** The one-line summary for the button's accessible name and the menu head. */
export function accountSummary(state: AccountState): AccountSummary {
  if (state.status === 'signed-in') {
    const head = `Signed in as ${state.display ?? 'your Synthetos account'}`;
    return supportsAccountSync()
      ? syncSummary(head)
      : { head, note: LOCAL_STORAGE_NOTE, sync: 'local' };
  }
  if (state.status === 'checking') return { head: 'Checking your account…', note: 'Saved in this browser', sync: 'local' };
  return { head: 'Not signed in', note: 'Saved in this browser', sync: 'local' };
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
    return h('button', { type: 'button', class: 'menu-item', 'data-action': 'sign-out', disabled: p.live, title: p.live ? SIGN_OUT_WHILE_LIVE : undefined, onClick: () => requestSignOut(p.onSignOut) }, Icon('cloud', 15), 'Sign out of Run');
  }
  if (!p.state.signIn) return h('p', { class: 'menu-foot', 'data-account': 'not-offered' }, NOT_OFFERED);
  if (p.live) return h('button', { type: 'button', class: 'menu-item', 'data-action': 'sign-in', disabled: true, title: SIGN_IN_WHILE_LIVE }, Icon('cloud', 15), 'Sign in');
  return h('a', { class: 'menu-item', href: signInHref(typeof location === 'undefined' ? '/' : location.pathname), 'data-action': 'sign-in' }, Icon('cloud', 15), 'Sign in');
}

function syncRow({ sync, label, note }: AccountSummary): ComponentChild {
  return h('div', { class: 'sync-row', 'data-sync': sync }, h('strong', null, label ?? note));
}

/** The menu without its own state: the shell's wrapper below owns open/closed. */
export function AccountMenuView(p: AccountMenuViewProps): ComponentChild {
  const summary = accountSummary(p.state);
  const buttonHead = p.state.status === 'signed-out' && !p.state.signIn ? NO_SIGN_IN : summary.head;
  const accessible = [buttonHead, summary.label, summary.note].filter(Boolean).join('. ');
  return h(
    'div',
    { class: 'account', onKeyDown: (event: KeyboardEvent) => {
      if (!p.open || event.key !== 'Escape' || !(event.currentTarget instanceof HTMLElement)) return;
      event.currentTarget.querySelector<HTMLButtonElement>('.account-button')?.focus();
      p.onToggle();
    } },
    h(
      'button',
      { type: 'button', class: 'account-button', 'aria-expanded': p.open ? 'true' : 'false', 'aria-controls': 'account-menu', 'aria-label': `Account: ${accessible}`, onClick: p.onToggle },
      avatar(p.state, 32),
      h('span', { class: 'sync-badge', 'data-sync': summary.sync, 'aria-hidden': 'true' }),
    ),
    p.open
      ? h(
          'div',
          { class: 'account-menu', ref: belowStrip, id: 'account-menu', role: 'group', 'aria-label': 'Account' },
          h('div', { class: 'account-id', 'data-account': p.state.status }, avatar(p.state, 40), h('div', null, h('strong', null, h('bdi', null, summary.head)), summary.label && summary.note ? h('small', null, summary.note) : null)),
          syncRow(summary),
          p.state.status === 'signed-in' && librarySyncView.value.status === 'quota'
            ? h('button', { type: 'button', class: 'menu-item', onClick: () => librarySyncActions.retry() }, 'Try again') : null,
          p.state.status === 'signed-in' ? h(PendingNames, null) : null,
          p.state.status === 'signed-in' && supportsAccountSync() ? h('button', { disabled: !browserWorkReady.value, class: 'menu-item', type: 'button',
            onClick: () => { p.onToggle(); void openBrowserWork(); } }, Icon('projects', 15), 'Work in this browser') : null,
          p.state.status === 'signed-in' ? h(ManageSessions, { live: p.live, menu: true }) : null,
          entry(p),
          p.state.status === 'signed-in' ? h('p', { class: 'menu-foot' }, SIGN_OUT_SCOPE) : null,
          h('button', { type: 'button', class: 'menu-item', 'data-action': 'report-problem', onClick: p.onReport }, Icon('flag', 15), 'Report a problem'),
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
import { descriptionDrafts } from '../projects/descriptionDrafts.ts';
