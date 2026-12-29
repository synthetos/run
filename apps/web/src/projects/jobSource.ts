import type { Job, Project } from '@synthetos/library';
import { projectsState } from './store.ts';

/** An open preview can outlive its stored bytes. Never match a replacement by name. */
export function missingSource(job: Job, project: Project | undefined): string | null {
  if (!project) return 'That project no longer exists.';
  const file = job.file;
  if (file && !project.files.some(f => f.id === file.fileId && f.hash === file.hash)) return 'That file is no longer in the project.';
  if (!project.jobs.some(j => j.id === job.id)) return 'That job no longer exists.';
  return null;
}

export function sourceProblem(job: Job | null): string | null {
  if (!job?.projectId || !projectsState.value.loaded) return null;
  return missingSource(job, projectsState.value.list.find(p => p.id === job.projectId));
}
