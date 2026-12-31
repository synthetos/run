/** Project header, editing actions, files and setup sections. */
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { ContextHelp } from '../shell/ContextHelp.tsx';
import { executionLock, openProjectFile } from '../workspace/fileBridge.ts';
import { Icon } from '../workspace/icons.ts';
import { activeJob } from '../workspace/jobModel.ts';

import { isGcodeFile } from './limits.ts';
import { projectUsage, type Project } from './store.ts';

import { ProjectTabs } from './projectTabs.tsx';
import { DrawingImport, JobRow } from './projectJobs.tsx';
import { Dropzone, fileLabel, FileRow, ImageTile, UsageMeter, useProjectUpload, useBlobUrl, type ImportRequest } from './projectMedia.tsx';
import { DescriptionSection, LinksSection, SetupSection } from './projectSections.tsx';
import { ProjectHead } from './projectHead.tsx';
function ProjectOpen({ project, onView }: { readonly project: Project; readonly onView: (view: string) => void }): ComponentChild {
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
  return h('div', { class: 'project-open' },
    h('div', { class: 'project-open-controls' },
      h('label', { class: 'field' }, h('span', null, 'G-code file'), h('select', { 'data-project': 'open-file', value: file?.id ?? '', disabled: busy || files.length === 0, onChange: (e: Event) => setSelected((e.currentTarget as HTMLSelectElement).value) },
        files.length === 0 ? h('option', { value: '' }, 'Add G-code with Choose files') : files.map((f) => h('option', { key: f.id, value: f.id }, fileLabel(project, f))))),
      h('button', { type: 'button', class: 'small primary', 'data-action': 'project-open', disabled: file === undefined || busy || executionLock.value !== null, onClick: open }, Icon('run', 14), busy ? 'Opening…' : 'Open in Job'),
      executionLock.value === null ? null : h(ContextHelp, { id: `project-open-locked-${project.id}`, label: 'Why opening another job is unavailable' }, `${executionLock.value} Stop the current job before opening another file.`)),
    error === null ? null : h('p', { class: 'fine tone-warn', role: 'alert' }, error));
}

export function ProjectDetail({ project, onView, onDeleted }: { readonly project: Project; readonly onView: (v: string) => void; readonly onDeleted: () => void }): ComponentChild {
  const [result, setResult] = useState<{ added: readonly string[]; refused: readonly string[] } | null>(null);
  const [importing, setImporting] = useState<ImportRequest | null>(null);
  const [imported, setImported] = useState<string | null>(null);
  const gcode = project.files.filter(isGcodeFile).length;
  const cover = useBlobUrl(project.cover);
  const upload = useProjectUpload(project, (added, refused) => setResult({ added, refused }));
  return h('article', { class: 'project-detail', 'data-project': 'detail', 'aria-labelledby': 'project-name' },
    h(ProjectHead, { project, onDeleted }),
    upload.input,
    h(ProjectTabs, { id: project.id, count: project.files.length, panels: {
      overview: h('div', { class: 'project-overview' },
        h('div', { class: 'project-cover' },
          cover === null ? h('div', { class: 'cover-empty' }, Icon('image', 28), 'Your first photo becomes the cover.') : h('img', { src: cover, alt: `Cover of ${project.name}` }),
        ),
        h('div', null,
          h(ProjectOpen, { key: project.id, project, onView }),
          gcode === 0 ? null : h('p', { class: 'fine' }, 'Open a job or choose a G-code file. ', h('button', { type: 'button', class: 'small quiet-link', 'data-action': 'project-go-run', onClick: () => onView('job') }, 'Back to Job')),
          h('h2', { class: 'tan-label' }, 'Jobs'),
          project.jobs.length === 0 ? h('p', { class: 'fine', 'data-project': 'no-jobs' }, 'Choose Open in Job on a G-code file. For a draft, open File in Job and choose More · save to project.') : h('ul', { class: 'file-list', 'data-project': 'jobs' }, project.jobs.map((j) => h(JobRow, { key: j.id, project, job: j, onView }))),
        )),
      files: h('div', { class: 'project-files' },
        h('h2', { class: 'tan-label' }, 'Files'),
        h(Dropzone, { busy: upload.busy, add: upload.add }),
        result === null
          ? null
          : h(
              'div',
              { role: 'status', 'data-project': 'upload-result' },
              result.added.length === 0 ? null : h('p', { class: 'fine' }, `Added ${result.added.join(', ')}.`),
              result.refused.length === 0 ? null : h('ul', { class: 'upload-errors' }, result.refused.map((r) => h('li', { key: r }, r))),
            ),
        project.files.length === 0 ? null : h('ul', { class: 'file-list' }, project.files.map((f) => h(FileRow, { key: f.id, project, file: f, onView, onImport: (r) => { setImported(null); setImporting(r); } }))),
        importing === null ? null : h(DrawingImport, { key: `${importing.file.id}:${importing.role}`, request: importing, onDone: (text) => { setImporting(null); setImported(text); } }),
        imported === null ? null : h('p', { class: 'fine', role: 'status', 'data-project': 'import-result' }, imported),
        project.images.length === 0 ? null : [h('h2', { key: 'h', class: 'tan-label' }, 'Photos'), h('ul', { key: 'l', class: 'image-strip' }, project.images.map((i) => h(ImageTile, { key: i.id, project, image: i })))],
        h(UsageMeter, { used: projectUsage(project) })),
      setup: h('div', null,
        h('h2', { class: 'tan-label' }, 'Cut with'),
        h(SetupSection, { project, onView })),
      notes: h('div', { class: 'project-sections' },
        h('section', null,
          h('h2', { class: 'tan-label' }, 'Description'),
          h(DescriptionSection, { project })),
        h('section', null,
          h('h2', { class: 'tan-label' }, 'Links'),
          h(LinksSection, { project }))),
    } }));
}
