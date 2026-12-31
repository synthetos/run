import { h, type ComponentChild } from 'preact';
import { Icon } from '../workspace/icons.ts';
import { useState } from 'preact/hooks';
import { projectDownload } from '../workspace/cloud/projectSyncState.ts';
import type { Project } from './store.ts';
import { useZipAction } from './useZipAction.ts';
import { DownloadProject, Notice } from './ProjectZipActions.tsx';

export function AccountProject({ project }: { readonly project: Project }): ComponentChild {
  const action = useZipAction();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const open = () => {
    setBusy(true); setError(false);
    void projectDownload.open(project.id).catch(() => setError(true)).finally(() => setBusy(false));
  };
  return h('section', { class: 'panel empty-panel', 'data-project': 'account-only' },
    Icon('cloud', 36), h('h2', null, project.name), h('p', null, 'In your account, not downloaded'),
    error ? h('p', { role: 'status' }, 'The download did not finish. Your account copy is safe; try again when sync is available.') : null,
    h('button', { type: 'button', class: 'primary', disabled: busy, onClick: open }, busy ? 'Downloading…' : 'Open project'),
    h(DownloadProject, { project, action, close: () => {} }),
    h(Notice, action));
}
