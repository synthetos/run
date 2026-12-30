import { h, type ComponentChild } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { sourceProblem } from '../../../projects/jobSource.ts';
import { projectStore } from '../../../projects/browserStore.ts';
import { projectsState } from '../../../projects/store.ts';
import { saveDraftToProject } from '../../fileBridge.ts';
import { type Job } from '../../jobModel.ts';

/** Under the job's file: the project it belongs to, or Save to project for a draft with a file open. */
export function JobProjectLine({ job, fileOpen, onNote }: { readonly job: Job | null; readonly fileOpen: boolean; readonly onNote: (n: string | null) => void }): ComponentChild {
  const projects = projectsState.value;
  const [target, setTarget] = useState('');
  useEffect(() => {
    if (job && !projects.loaded) void projectStore();
  }, [job?.projectId, projects.loaded]);
  if (job === null) return null;
  if (job.projectId !== null) {
    const project = projects.list.find((p) => p.id === job.projectId) ?? null;
    const problem = sourceProblem(job);
    return h('p', { class: 'fine job-project' }, !problem && project ? 'In project ' : null,
      h('span', { 'data-job': 'project' }, problem ?? project?.name ?? 'Loading projects…'));
  }
  if (!fileOpen) return null;
  return h(
    'div',
    { class: 'job-save', 'data-job': 'save' },
    h('span', null, 'Save to a project'),
    h(
      'select',
      { 'aria-label': 'Project for this draft', value: target, 'data-job': 'save-target', onChange: (e: Event) => setTarget((e.currentTarget as HTMLSelectElement).value) },
      h('option', { value: '' }, projects.list.length === 0 ? 'Projects → New project' : 'Choose a project'),
      projects.list.map((p) => h('option', { key: p.id, value: p.id }, p.name)),
    ),
    h('button', { type: 'button', class: 'small', 'data-action': 'job-save-to-project', disabled: target === '', onClick: () => void saveDraftToProject(target).then((r) => onNote(r.ok ? `Saved “${r.job.name}” to the project.` : r.reason)) }, 'Save'),
  );
}
