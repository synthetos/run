import { h, type ComponentChild } from 'preact';
import { librarySavedText, librarySyncActions, librarySyncView } from './librarySync.ts';
import { PendingSignOut } from './PendingProjects.tsx';
import { BrowserWorkDialog } from './BrowserWorkDialog.tsx';
import { openBrowserWork } from './browserWork.ts';
import { supportsAccountSync } from './syncHost.ts';

export function librarySavedLine(saved: boolean): ComponentChild {
  const view = librarySyncView.value;
  const label = librarySavedText(saved);
  return view.mode === 'account' && view.browserOnly && supportsAccountSync()
    ? h('button', { class: 'work-link', type: 'button', title: 'Work in this browser', onClick: openBrowserWork }, view.status === 'saved' ? 'Work in this browser' : label)
    : label;
}

export function LibrarySyncNotice(): ComponentChild {
  const view = librarySyncView.value;
  return h('div', { 'data-library-sync': view.mode },
    h(PendingSignOut, null),
    view.mode === 'account' && supportsAccountSync() ? h(BrowserWorkDialog, null) : null,
    view.notice === null && !view.toolNotices?.length ? null : h('aside', { class: 'toast library-sync-notice', role: 'status', 'data-library-notice': '' }, view.notice ? h('p', null, view.notice) : null,
      view.toolNotices?.map(line => h('p', { key: line }, line)),
      view.remaining.length ? h('ul', null, ...view.remaining.map(name => h('li', { key: name }, name))) : null,
      ['quota', 'refused'].includes(view.status) ? h('button', { type: 'button', onClick: () => librarySyncActions.retry() }, 'Try again') : null,
      h('button', { type: 'button', onClick: () => librarySyncActions.dismiss() }, 'Dismiss')),
  );
}
