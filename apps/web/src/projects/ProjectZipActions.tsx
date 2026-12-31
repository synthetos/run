import { backupScope, recordExport } from '../workspace/backupHistory.ts';
import { exportProjects, importProjects } from './zip/projects.ts';
import { h, type ComponentChild } from 'preact';
import { projectDownload } from '../workspace/cloud/projectSyncState.ts';
import { isActiveProjectStore, publishProjects } from './browserStore.ts';
import type { Project, ProjectStore } from './store.ts';
import { exportProjectZip } from './zip/export.ts';
import type { useZipAction } from './useZipAction.ts';

function saveZip(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob); const link = document.createElement('a');
  link.href = url; link.download = `${name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'project'}.zip`;
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export function Notice({ text, error }: { text: string; error: boolean }): ComponentChild {
  return text ? h('p', { class: `fine${error ? ' tone-warn' : ''}`, role: error ? 'alert' : 'status', 'data-project-zip': 'notice' }, text) : null;
}
export function DownloadProject({ project, action, close }: { project: Project; action: ReturnType<typeof useZipAction>; close(): void }): ComponentChild {
  const download = () => action.run(async (store, progress) => {
    progress('Preparing project ZIP…');
    const blob = await exportProjectZip(store, project.id, { progress, download: projectDownload.open });
    if (!isActiveProjectStore(store)) throw new Error('The account changed; download the project again.');
    saveZip(blob, project.name); return 'Project ZIP ready.';
  });
  return h('button', { type: 'button', disabled: action.busy, 'data-action': 'project-download',
    onClick: () => { close(); void download(); } }, 'Download project');
}
export function importOne(file: File, onImported: (id: string) => void, action: ReturnType<typeof useZipAction>) {
  return action.run(async (store, progress) => {
    progress('Reading project ZIP…');
    try {
      if (!file.name.toLowerCase().endsWith('.zip')) throw new Error('Choose a project zip file.');
      const project = await store.importZip(file, { progress });
      if (isActiveProjectStore(store)) onImported(project.id);
      return `Imported ${project.name}.`;
    } finally { publishProjects(store); }
  });
}

export async function downloadAllProjects(store: ProjectStore, progress: (message: string) => void): Promise<string> {
  const scope = backupScope.peek();
  progress('Preparing all projects…');
  const blob = await exportProjects(store, { progress, download: projectDownload.open, active: () => isActiveProjectStore(store) });
  if (!isActiveProjectStore(store)) throw new Error('The account changed. Download again.');
  saveZip(blob, 'run-projects-' + new Date().toISOString().slice(0, 10));
  recordExport('projects', scope);
  return 'Projects ZIP ready.';
}

export function importAll(file: File, action: ReturnType<typeof useZipAction>) {
  return action.run(async (store, progress) => {
    progress('Checking projects…');
    try {
      const count = await importProjects(store, file, { progress, active: () => isActiveProjectStore(store) });
      return count === 1 ? 'Imported 1 project.' : `Imported ${count} projects.`;
    } finally { publishProjects(store); }
  });
}
