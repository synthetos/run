/** Project file controls, image previews and storage usage. */
import { usePendingEdit } from './pendingEdit.ts';
import { h, type ComponentChild } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { executionLock, openProjectFile } from '../workspace/fileBridge.ts';
import { Icon } from '../workspace/icons.ts';
import { updateActiveJob, withSetup } from '../workspace/jobModel.ts';
import { uiLevel } from '../workspace/jobWorkflow.ts';
import { fileMetaText } from './fileMeta.ts';
import { reportProjectError, withProjects as act, projectStore, projectScope } from './browserStore.ts';
import { formatBytes, isGcodeFile, LIMITS, ROLE_LABEL, type FileRole } from './limits.ts';
import { type Project, type ProjectFile } from './store.ts';
import { JOB_ROLE_LABEL, rolesFor, type JobRole } from './useInJob.ts';

export function fileLabel(project: Project, file: ProjectFile): string {
  const matches = project.files.filter(f => f.name === file.name);
  if (matches.length < 2) return file.name;
  return `${file.name} (${matches.findIndex(f => f.id === file.id) + 1})`;
}

/** URLs are scoped to the current project session and revoked when the image or account changes. */
export function useBlobUrl(id: string | null): string | null {
  const key = `${projectScope.value}/${id}`;
  const [current, setCurrent] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (id === null) return;
    let live = true; let url: string | null = null;
    void projectStore().then(s => s.blob(id)).then(blob => {
      if (blob === null || !live) return;
      url = URL.createObjectURL(blob); setCurrent({ key, url });
    }).catch(() => undefined);
    return () => { live = false; if (url !== null) URL.revokeObjectURL(url); };
  }, [key, id]);
  return current?.key === key ? current.url : null;
}

export function dateText(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function Thumb({ project }: { readonly project: Project }): ComponentChild {
  const url = useBlobUrl(project.cover);
  return h('span', { class: 'project-thumb', 'aria-hidden': 'true' }, url === null ? Icon('projects', 20) : h('img', { src: url, alt: '' }));
}

export function UsageMeter({ used }: { readonly used: number }): ComponentChild {
  const share = Math.min(1, used / LIMITS.project);
  return h(
    'div',
    { class: 'usage', 'data-project': 'usage' },
    h('span', null, `${formatBytes(used)} of ${formatBytes(LIMITS.project)} used`),
    h('div', { class: 'usage-bar', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': LIMITS.project, 'aria-valuenow': used, 'aria-label': 'Project storage used', 'data-level': share > 0.85 ? 'high' : 'ok' }, h('span', { style: { width: `${(share * 100).toFixed(1)}%` } })),
  );
}

// ---------------------------------------------------------------- files and images

export function useProjectUpload(project: Project, onResult: (added: readonly string[], refused: readonly string[]) => void) {
  const [busy, setBusy] = useState(false);
  const add = (files: readonly File[], picker?: HTMLElement): void => {
    if (busy || files.length === 0) return;
    setBusy(true);
    void act((s) => s.add(project.id, files, project))
      .then((r) => onResult(r.added, r.refused), (e: unknown) => onResult([], [e instanceof Error ? e.message : String(e)]))
      .finally(() => {
        setBusy(false);
        // Disabling the picker moves focus to the body. Never take it back from another control.
        if (picker) requestAnimationFrame(() => {
          if (picker.isConnected && document.activeElement === document.body) picker.focus();
        });
      });
  };
  const input = h('input', {
    type: 'file', hidden: true, multiple: true, disabled: busy, 'data-project': 'file-input',
    onChange: (event: Event) => {
      const target = event.currentTarget as HTMLInputElement;
      const source = target.ownerDocument?.activeElement;
      add([...(target.files ?? [])], source?.matches('[data-project=choose-files], [data-project=first-files]') ? source as HTMLElement : undefined);
      target.value = '';
    },
  });
  return { input, busy, add };
}

export function Dropzone({ busy, add, overview }: Pick<ReturnType<typeof useProjectUpload>, 'busy' | 'add'> & { overview?: boolean }): ComponentChild {
  const [over, setOver] = useState(false);
  return h(
    'div',
    {
      class: `dropzone${overview ? ' first-drop' : ''}${over ? ' is-over' : ''}`,
      'data-project': overview ? 'overview-drop' : 'dropzone',
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setOver(false);
        add([...(e.dataTransfer?.files ?? [])]);
      },
    },
    Icon('upload', overview ? 44 : 22),
    h('div', { class: 'grow' }, h('strong', null, busy ? 'Adding…' : 'Drop files here'), h('span', null, `G-code up to ${formatBytes(LIMITS.gcode)}, other files up to ${formatBytes(LIMITS.other)}, photos up to ${formatBytes(LIMITS.imageBeforeEncode)}. Run removes location data from photos.`)),
    h('button', {
      type: 'button', class: 'file-button primary', disabled: busy, 'data-project': overview ? 'first-files' : 'choose-files',
      onClick: (event: Event) => (event.currentTarget as HTMLElement).closest('.project-detail')
        ?.querySelector<HTMLInputElement>('[data-project=file-input]')?.click(),
    }, Icon('plus', 14), 'Choose files'),
  );
}

/** What "Use in Job" asked for: a drawing to check and accept, with the role it would take. */
export interface ImportRequest {
  readonly file: ProjectFile;
  readonly role: Exclude<JobRole, 'gcode' | 'reference'>;
}

/** File actions share the central opener with the project header and Files drawer. */
export function FileRow({ project, file, onView, onImport, openLabel = 'Open in Job' }: { readonly project: Project; readonly file: Project['files'][number]; readonly onView: (v: string) => void; readonly onImport: (r: ImportRequest) => void; readonly openLabel?: string }): ComponentChild {
  const [error, setError] = useState<string | null>(null);
  const advanced = uiLevel.value.value === 'advanced';
  const [menu, setMenu] = useState(false);
  const open = (): void => {
    setError(null);
    const opener = document.activeElement;
    void openProjectFile(project.id, file.id).then((r) => {
      if (r.ok) {
        onView('job');
        requestAnimationFrame(() => {
          if (document.activeElement === document.body || document.activeElement === opener) document.querySelector<HTMLElement>('[data-job-step][aria-current="step"]')?.focus();
        });
      } else setError(r.reason);
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : 'The file could not be opened.'));
  };
  const use = (role: JobRole): void => {
    setMenu(false);
    if (executionLock.value !== null) { setError(executionLock.value); return; }
    if (role === 'gcode') open();
    else if (role === 'reference') {
      setError(null);
      const job = updateActiveJob((j) => (j.setup.references.some((x) => x.fileId === file.id) ? j : withSetup(j, { references: [...j.setup.references, { fileId: file.id, name: file.name, hash: file.hash }] })));
      if (job === null) setError('No job is open yet.');
    } else onImport({ file, role });
  };
  return h(
    'li',
    { class: 'file-row', 'data-role': file.role, 'data-project-file': file.name },
    h('span', { class: 'file-icon', 'aria-hidden': 'true' }, Icon(file.role === 'gcode' ? 'file' : file.role === 'drawing' ? 'ruler' : 'lines', 18)),
    h(
      'div',
      { class: 'file-name' },
      h('strong', { title: file.name }, fileLabel(project, file)),
      h('small', null, fileMetaText(formatBytes(file.size), dateText(file.addedAt), file.hash, advanced)),
      !advanced && file.note && h('small', { class: 'saved-file-note' }, file.note),
      error === null ? null : h('small', { class: 'tone-warn', role: 'alert' }, error),
    ),
    h(
      'div',
      { class: 'row-actions' },
      isGcodeFile(file) ? h('button', { type: 'button', class: 'small', 'data-action': 'project-open-in-run', disabled: executionLock.value !== null, title: executionLock.value ?? undefined, onClick: open }, Icon('run', 14), openLabel) : null,
      h(
        'span',
        { class: 'use-menu' },
        h('button', { type: 'button', class: 'small', 'data-action': 'project-use-in-job', 'aria-haspopup': 'menu', 'aria-expanded': menu ? 'true' : 'false', onClick: () => setMenu(!menu) }, 'Add to this job', Icon('chevron', 12)),
        menu
          ? h(
              'div',
              { class: 'account-menu use-menu-list', role: 'menu', 'aria-label': `Use ${file.name} in the job as` },
              rolesFor(file).map((role) => h('button', { type: 'button', key: role, class: 'menu-item', role: 'menuitem', 'data-use-as': role, onClick: () => use(role) }, JOB_ROLE_LABEL[role])),
            )
          : null,
      ),
      h('button', { type: 'button', class: 'small icon-button quiet', 'aria-label': `Remove ${file.name}`, 'data-action': 'project-remove-file', onClick: () => void act((s) => s.removeFile(project.id, file.id, project)).catch(reportProjectError) }, Icon('trash', 15)),
    ),
    (advanced || file.role === 'other') && h(
      'div',
      { class: 'file-edit' },
      h(
        'select',
        {
          value: file.role,
          'aria-label': `Role of ${file.name}`,
          'data-project': 'file-role',
          onChange: (e: Event) => {
            const role = (e.currentTarget as HTMLSelectElement).value as FileRole;
            void act((s) => s.updateFile(project.id, file.id, { role }, project)).catch((x: unknown) => setError(x instanceof Error ? x.message : String(x)));
          },
        },
        (Object.keys(ROLE_LABEL) as FileRole[]).map((r) => h('option', { key: r, value: r }, ROLE_LABEL[r])),
      ),
      advanced && h(FileNote, { project, file }),
    ),
  );
}

export function ImageTile({ project, image }: { readonly project: Project; readonly image: Project['images'][number] }): ComponentChild {
  const url = useBlobUrl(image.id);
  const cover = project.cover === image.id;
  return h(
    'li',
    { class: 'image-tile', 'data-project-image': image.name },
    url === null ? null : h('img', { src: url, alt: image.name, width: image.width, height: image.height }),
    h(
      'div',
      { class: 'tile-actions' },
      h('button', { type: 'button', class: 'small', disabled: cover, 'data-action': 'project-set-cover', onClick: () => void act((s) => s.setCover(project.id, image.id, project)).catch(reportProjectError) }, cover ? 'Cover' : 'Make cover'),
      h(
        'button',
        {
          type: 'button',
          class: 'small',
          'aria-label': `Remove ${image.name}`,
          'data-action': 'project-remove-image',
          onClick: () =>
            void act((s) => s.removeImage(project.id, image.id, project)).catch(reportProjectError),
        },
        Icon('trash', 13),
      ),
    ),
  );
}


function FileNote({ project, file }: { project: Project; file: ProjectFile }): ComponentChild {
  const [draft, setDraft] = useState<{ base: Project; original: string; note: string } | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  usePendingEdit(draft !== null);
  return h('div', null, h('input', {
        class: 'note-input',
        type: 'text',
        value: draft?.note ?? file.note, disabled: saving,
        maxLength: 500,
        placeholder: 'Add a note or version number',
        'aria-label': `Note for ${file.name}`,
        'data-project': 'file-note',
        onInput: (e: Event) => {
          const note = (e.currentTarget as HTMLInputElement).value;
          const original = draft?.original ?? file.note;
          setDraft(note === original ? null : { base: draft?.base ?? project, original, note });
          if (note === original) setError('');
        },
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key === 'Escape') { setDraft(null); setError(''); }
        },
        onBlur: () => {
          if (!draft || saving) return;
          setSaving(true);
          void act(s => s.updateFile(project.id, file.id, { note: draft.note }, draft.base)).then(
            () => { setDraft(null); setError(''); },
            (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
          ).finally(() => setSaving(false));
        },
      }), error ? h('small', { role: 'alert', class: 'tone-warn' }, error) : null);
}
