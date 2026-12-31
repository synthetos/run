import { h, type ComponentChild } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../workspace/icons.ts';
import { reportProjectError, withProjects as act } from './browserStore.ts';
import { rememberDescription } from './descriptionDrafts.ts';
import { usePendingEdit } from './pendingEdit.ts';
import { dateText } from './projectMedia.tsx';
import { DownloadProject, Notice } from './ProjectZipActions.tsx';
import { useDisclosure } from './projectsMenu.tsx';
import type { Project } from './store.ts';
import { useZipAction } from './useZipAction.ts';

function ProjectActions({ project, onDeleted }: { project: Project; onDeleted(): void }): ComponentChild {
  const { open, trigger, setOpen, onKeyDown } = useDisclosure();
  const action = useZipAction();
  const [confirming, setConfirming] = useState<Project | null>(null);
  if (confirming) {
    const count = confirming.files.length + confirming.images.length;
    return h('div', { class: 'project-removal' },
      h('span', null, `Delete “${confirming.name}” and its ${count} ${count === 1 ? 'file' : 'files'}?`),
      h('button', { type: 'button', 'data-action': 'project-cancel-delete', onClick: () => setConfirming(null) }, 'Keep it'),
      h('button', { type: 'button', class: 'danger', 'data-action': 'project-confirm-delete',
        onClick: () => void act(s => s.remove(project.id, confirming)).then(() => {
          rememberDescription(project, project.description);
          onDeleted();
        }, reportProjectError) }, 'Delete project'));
  }
  return h('div', { class: 'project-actions' },
    h(Notice, action),
    h('div', { class: 'projects-menu', onKeyDown },
      h('button', { type: 'button', ref: trigger, disabled: action.busy, 'aria-expanded': open,
        'aria-label': 'Project menu', class: 'quiet icon-button', onClick: () => setOpen(!open) }, '•••'),
      open && h('div', { class: 'projects-options' },
        h(DownloadProject, { project, action, close: () => setOpen(false) }),
        // Restore Share to forum here when forum sharing works.
        h('button', { type: 'button', 'data-action': 'project-delete', onClick: () => {
          setOpen(false);
          setConfirming(project);
        } }, 'Delete project'))));
}

export function ProjectHead({ project, onDeleted }: { readonly project: Project; readonly onDeleted: () => void }): ComponentChild {
  const [renaming, setRenaming] = useState<Project | null>(null);
  const [name, setName] = useState(project.name);
  const [nameError, setNameError] = useState<string | null>(null);
  usePendingEdit(renaming !== null && name !== renaming.name);
  useEffect(() => {
    setName(project.name);
    setRenaming(null);
  }, [project.id]);
  const restoreFocus = useRef(false);
  function finishRename() {
    restoreFocus.current = true;
    setRenaming(null);
  }
  const saveName = (): void => {
    if (!renaming) return;
    if (name === renaming.name) { finishRename(); return; }
    void act((s) => s.rename(project.id, name, renaming)).then(
      finishRename,
      (error: unknown) => setNameError(error instanceof Error ? error.message : String(error)),
    );
  };
  const cancel = () => { setNameError(null); setName(project.name); finishRename(); };
  return h('div', { class: 'pj-hero' },
    h('div', { class: 'project-title' },
      renaming
        ? h('form', {
            class: 'project-title-row', onSubmit: (event: Event) => { event.preventDefault(); saveName(); },
            onKeyDown: (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); cancel(); } },
          },
          h('input', { id: 'project-name', class: 'rename', type: 'text', value: name, maxLength: 120, 'aria-label': 'Project name',
            'data-project': 'name-input', ref: (el: HTMLInputElement | null) => el?.focus(),
            onInput: (event: Event) => { setNameError(null); setName((event.currentTarget as HTMLInputElement).value); } }),
          h('button', { type: 'submit', class: 'small primary', 'data-action': 'project-save-name' }, 'Save'),
          h('button', { type: 'button', class: 'small', 'data-action': 'project-cancel-rename', onClick: cancel }, 'Cancel'))
        : h('div', { class: 'project-title-row' }, h('h1', { id: 'project-name', 'data-project': 'name' }, project.name),
          h('button', { type: 'button', class: 'small icon-button quiet', 'aria-label': 'Rename the project',
            'data-action': 'project-rename',
            ref: (button: HTMLButtonElement | null) => {
              if (!button || !restoreFocus.current) return;
              restoreFocus.current = false;
              button.focus();
            },
            onClick: () => { setName(project.name); setNameError(null); setRenaming(project); } }, Icon('edit', 17))),
      renaming && nameError !== null && h('p', { class: 'fine tone-warn', role: 'alert' }, nameError),
      h('p', { class: 'project-meta' },
        `${project.files.length} ${project.files.length === 1 ? 'file' : 'files'} · ${project.images.length} ${project.images.length === 1 ? 'photo' : 'photos'} · changed ${dateText(project.updatedAt)}`)),
    h(ProjectActions, { project, onDeleted }));
}
