import { cycleTab } from '../dialogs/cycleTab.ts';
import { signal } from '@preact/signals';
import { h, type ComponentChild } from 'preact';
import { accountIdentity, accountState } from '../../live/account.ts';
import { DialogWrap } from '../dialogs/DialogWrap.tsx';
import { librarySyncView } from './librarySync.ts';
import { descriptionDrafts } from '../../projects/descriptionDrafts.ts';

export function pendingStatus(): string | null {
  const view = librarySyncView.value;
  if (!view.pendingProjects?.length) return null;
  if (view.unavailable === 401) return 'Sign in again to sync your projects.';
  if (view.unavailable === 503) return 'Account sync is unavailable.';
  if (view.status === 'quota') return 'Account storage is full.';
  if (view.status === 'refused') return 'Upload failed. Check the files in Projects.';
  return view.status === 'retry' ? 'Waiting to retry.' : 'Saving projects…';
}

export function PendingNames(): ComponentChild {
  const view = librarySyncView.value;
  const names = [...view.pendingProjects ?? [], ...view.pendingLibrary ?? []];
  for (const draft of descriptionDrafts.value.values()) names.push(draft.base.name);
  if (!names?.length) return null;
  return h('div', { class: 'menu-foot' }, 'Not saved to your account yet',
    h('ul', { class: 'pending-projects' }, names.map((name, i) => h('li', { key: i }, h('bdi', null, name)))));
}

const request = signal<{ subject: string | undefined; proceed: () => void } | null>(null);
const cancel = () => { request.value = null; };
const focusCancel = (button: HTMLButtonElement | null) => button?.focus();

export function requestSignOut(proceed: () => void): void {
  const view = librarySyncView.peek();
  if (!view.pendingProjects?.length && !view.pendingLibrary?.length && !descriptionDrafts.peek().size) return proceed();
  request.value = { subject: accountIdentity.peek()?.subject, proceed };
}

export function PendingSignOut(): ComponentChild {
  const current = request.value;
  if (!current || accountState.value.status !== 'signed-in' || current.subject !== accountIdentity.value?.subject) return null;
  const pending = pendingStatus() !== null || !!librarySyncView.value.pendingLibrary?.length;
  return h(DialogWrap, { class: 'dialog-wrap', onDismiss: cancel },
    h('section', { class: 'dialog', role: 'alertdialog', onKeyDown: cycleTab, 'aria-modal': 'true', 'aria-labelledby': 'pending-title' },
      h('h2', { id: 'pending-title' }, 'Sign out of Run?'),
      h(PendingNames, null),
      !pending && descriptionDrafts.value.size ? null : h('p', { role: 'status' }, !pending ? 'No projects are waiting to sync.' :
        'Signing out pauses uploads. Sign back in here with the same account to retry. Download a backup before switching browsers.'),
      h('div', { class: 'view-actions' },
        h('button', { type: 'button', ref: focusCancel, 'data-action': 'cancel-sign-out', onClick: cancel }, 'Cancel'),
        h('button', { type: 'button', 'data-action': 'confirm-sign-out', onClick: () => { cancel(); current.proceed(); } }, 'Sign out of Run'))));
}
