import { librarySavedLine } from '../workspace/cloud/SyncNotice.tsx';
import { librarySyncView } from '../workspace/cloud/librarySync.ts';
import { accountProjects, projectDownload } from '../workspace/cloud/projectSyncState.ts';
import { AccountProject } from './AccountProject.tsx';
/** Project navigation and account download prompts. */
import { signal } from '@preact/signals';
import { h, type ComponentChild } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { Icon } from '../workspace/icons.ts';
import { withProjects as act, projectError, projectStore } from './browserStore.ts';
import { descriptionDrafts } from './descriptionDrafts.ts';
import { pendingEditors } from './pendingEdit.ts';
import { formatBytes } from './limits.ts';
import { projectsState, projectUsage } from './store.ts';

import { ProjectDetail } from './ProjectDetail.tsx';
import { AllProjectsZip, ImportProject } from './ProjectZipActions.tsx';
import { dateText, Thumb } from './projectMedia.tsx';
export { projectStore };
const selectedProjectId = signal<string | null>(null);

function projectSavedLine(persistent: boolean): ComponentChild {
  if ((descriptionDrafts.value.size || pendingEditors.value) && librarySyncView.value.status === 'saved') return 'Unsaved changes';
  return librarySavedLine(persistent);
}

export function ProjectsView({ onView }: { readonly onView: (v: string) => void }): ComponentChild {
  const state = projectsState.value;
  const openId = selectedProjectId.value;
  const remote = accountProjects.value;
  const setOpenId = (id: string | null): void => { selectedProjectId.value = id; };
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void projectStore();
  }, []);
  const open = state.list.find((p) => p.id === openId) ?? state.list[0] ?? null;
  const create = (): void => {
    void act((s) => s.create(`Project ${state.list.length + 1}`)).then((p) => setOpenId(p.id));
  };
  return h(
    'div',
    { class: 'projects-view' },
    h(
      'div',
      { class: 'view-head' },
      h('div', { class: 'title-block' }, h('h1', null, 'Projects'), h('p', null, state.loaded && !state.persistent ? 'This browser refused storage: projects last for this page only.' : 'Files, photos, notes and setup.')),
      h('p', { class: 'sync-line', 'data-project-saved': '', role: 'status' }, projectSavedLine(state.persistent)),
      projectError.value ? h('p', { role: 'alert', class: 'fine tone-warn' }, projectError.value) : null,
      h('div', { class: 'view-actions' }, h(AllProjectsZip, { disabled: !state.loaded, empty: state.list.length === 0 }), h(ImportProject, { onImported: setOpenId, disabled: !state.loaded }), h('button', { type: 'button', class: 'primary', disabled: !state.loaded, 'data-action': 'project-new', onClick: create }, Icon('plus', 16), 'New project')),
    ),
    h(
      'div',
      { class: 'projects-layout' },
      h(
        'nav',
        { class: 'project-list-panel', 'aria-label': 'Projects' },
        h('div', { class: 'project-list-head' }, h('strong', null, !state.loaded ? 'Projects' : state.list.length === 0 ? 'No projects' : `${state.list.length} ${state.list.length === 1 ? 'project' : 'projects'}`), h('span', { class: 'fine' }, librarySyncView.value.mode === 'account' ? 'Your projects' : 'In this browser')),
        state.list.length === 0
          ? h('div', { class: 'project-empty' }, state.loaded ? 'Create or import a project.' : 'Loading projects…')
          : h(
              'div',
              { class: 'project-list' },
              state.list.map((p) =>
                h(
                  'button',
                  { type: 'button', key: p.id, class: 'project-row', 'aria-current': open?.id === p.id ? 'true' : undefined, 'data-project-row': p.name, onClick: () => { setOpenId(p.id); if (remote.includes(p.id)) void projectDownload.open(p.id).catch(() => undefined); } },
                  h(Thumb, { project: p }),
                  h('span', null, h('strong', null, p.name), h('small', null, remote.includes(p.id) ? 'In your account, not downloaded' : `${p.files.length} ${p.files.length === 1 ? 'file' : 'files'} · ${formatBytes(projectUsage(p))} · ${dateText(p.updatedAt)}`)),
                ),
              ),
            ),
      ),
      open === null
        ? h('div', { class: 'panel empty-panel project-detail-empty' }, state.loaded ? [
            h('h2', { key: 'title' }, 'Start a project'),
            h('p', { key: 'new' }, 'Choose New project to add files.'),
            h('p', { key: 'import' }, 'Choose Import project for a ZIP from Download project.'),
            h('p', { key: 'import-all' }, 'Choose Import all projects for a ZIP from Download all projects.'),
          ] : null)
        : remote.includes(open.id) ? h(AccountProject, { key: open.id, project: open }) : h(ProjectDetail, { key: open.id, project: open, onView, onDeleted: () => setOpenId(null) }),
    ),
  );
}

