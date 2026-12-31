/** Project header, editing actions, files and setup sections. */
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { SetupFacts } from './stockDrawing.tsx';
import { ProjectOpen } from './projectOverview.tsx';
import { classify, isGcodeFile } from './limits.ts';
import { projectUsage, type Project } from './store.ts';

import { ProjectTabs, useProjectTab } from './projectTabs.tsx';
import { DrawingImport, JobRow } from './projectJobs.tsx';
import { Dropzone, FileRow, ImageTile, UsageMeter, useProjectUpload, type ImportRequest } from './projectMedia.tsx';
import { DescriptionSection, LinksSection, SetupSection } from './projectSections.tsx';
import { ProjectHead } from './projectHead.tsx';
export function ProjectDetail({ project, onView, onDeleted }: { readonly project: Project; readonly onView: (v: string) => void; readonly onDeleted: () => void }): ComponentChild {
  const [result, setResult] = useState<{ added: readonly string[]; refused: readonly string[] } | null>(null);
  const [importing, setImporting] = useState<ImportRequest | null>(null);
  const [imported, setImported] = useState<string | null>(null);
  const tab = useProjectTab(project.id);
  const upload = useProjectUpload(project, (added, refused) => {
    setResult({ added, refused });
    if (tab.active === 'overview' && !project.files.some(isGcodeFile) && !added.some(name => classify(name) === 'gcode')) tab.choose('files');
  });
  return h('article', { class: 'project-detail', 'data-project': 'detail', 'aria-labelledby': 'project-name' },
    h(ProjectHead, { project, onDeleted }),
    upload.input,
    h(ProjectTabs, { tab, count: project.files.length, panels: {
      overview: h('div', { class: 'project-overview' },
        h(ProjectOpen, { key: project.id, project, onView, upload }),
        project.files.some(isGcodeFile) && h(SetupFacts, { setup: project.setup, choose: () => tab.choose('setup') }),
        h('div', null,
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
