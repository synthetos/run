import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { DrawingImport } from './projectJobs.tsx';
import { Dropzone, FileRow, ImageTile, UsageMeter, type useProjectUpload, type ImportRequest } from './projectMedia.tsx';
import { projectUsage, type AddResult, type Project } from './store.ts';

export function useProjectFiles({ project, upload, result, onView }: {
  project: Project;
  upload: ReturnType<typeof useProjectUpload>;
  result: AddResult | null;
  onView(view: string): void;
}): ComponentChild {
  const [importing, setImporting] = useState<ImportRequest | null>(null);
  const [imported, setImported] = useState<string | null>(null);
  return h('div', { class: 'project-files' },
    project.files.length === 0 ? null : h('div', { class: 'file-space' }, h('ul', { class: 'file-list' }, project.files.map((f) => h(FileRow, { key: f.id, project, file: f, onView, onImport: (r) => { setImported(null); setImporting(r); } })))),
    result === null
      ? null
      : h(
          'div',
          { role: 'status', 'data-project': 'upload-result' },
          result.added.length === 0 ? null : h('p', { class: 'fine' }, `Added ${result.added.join(', ')}.`),
          result.refused.length === 0 ? null : h('ul', { class: 'upload-errors' }, result.refused.map((r) => h('li', { key: r }, r))),
        ),
    importing === null ? null : h(DrawingImport, { key: `${importing.file.id}:${importing.role}`, request: importing, onDone: (text) => { setImporting(null); setImported(text); } }),
    imported === null ? null : h('p', { class: 'fine', role: 'status', 'data-project': 'import-result' }, imported),
    (!importing || project.images.length > 0) && h('div', { class: 'project-add-files' },
      project.images.length > 0 && h('div', { class: 'project-photos' },
        h('h2', { class: 'tan-label' }, 'Photos'),
        h('ul', { class: 'image-strip' }, project.images.map((i) => h(ImageTile, { key: i.id, project, image: i })))),
      !importing && h(Dropzone, { busy: upload.busy, add: upload.add })),
    h(UsageMeter, { used: projectUsage(project) }));
}
