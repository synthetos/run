import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { executionLock, openProjectFile } from '../workspace/fileBridge.ts';
import { Icon } from '../workspace/icons.ts';
import { activeJob } from '../workspace/jobModel.ts';
import { formatBytes, isGcodeFile } from './limits.ts';
import { dateText, Dropzone, fileLabel, useBlobUrl, type useProjectUpload } from './projectMedia.tsx';
import type { Project } from './store.ts';

export function ProjectOpen({ project, onView, upload }: { readonly project: Project; upload: ReturnType<typeof useProjectUpload>; readonly onView: (view: string) => void }): ComponentChild {
  const files = project.files.filter(isGcodeFile);
  const [selected, setSelected] = useState(activeJob.value?.projectId === project.id ? activeJob.value.file?.fileId ?? '' : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = files.find((f) => f.id === selected) ?? files[0];
  const open = (): void => {
    if (file === undefined || busy || executionLock.value !== null) return;
    setBusy(true);
    setError(null);
    void openProjectFile(project.id, file.id).then((r) => {
      if (r.ok) onView('job');
      else setError(r.reason);
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : 'The file could not be opened.')).finally(() => setBusy(false));
  };
  const cover = useBlobUrl(project.cover);
  if (!file) return h(Dropzone, { busy: upload.busy, add: upload.add, overview: true });
  const reason = executionLock.value === null ? null : `${executionLock.value} Stop the job to open another file.`;
  return h('div', { class: cover ? 'project-cut with-photo' : 'project-cut' },
    cover && h('img', { src: cover, alt: `Cover of ${project.name}` }),
    h('div', { class: 'project-file-card' },
      h('div', { class: 'project-cut-info' },
        h('div', { class: 'tan-label' }, 'G-code file'),
        h('div', { class: 'cut-name', title: file.name }, fileLabel(project, file)),
        h('div', { class: 'cut-meta' }, `${formatBytes(file.size)} · added ${dateText(file.addedAt)}`),
        files.length > 1 && h('label', { class: 'cut-picker' },
          `${files.length} G-code files`, Icon('chevron', 14),
          h('select', { 'data-project': 'open-file', value: file.id, disabled: busy, 'aria-label': 'G-code file',
            onChange: (event: Event) => { setError(null); setSelected((event.currentTarget as HTMLSelectElement).value); } },
            files.map(f => h('option', { key: f.id, value: f.id }, fileLabel(project, f))))),
        reason ? h('p', { class: 'cut-meta' }, reason) : error && h('p', { class: 'fine tone-warn', role: 'alert' }, error)),
      h('button', { type: 'button', class: 'primary', 'data-action': 'project-open', disabled: busy || !!reason, onClick: open },
        Icon('run', 18), busy ? 'Opening…' : 'Open in Job')));
}
