import type { Project } from '@synthetos/library';
import { DescriptionError } from './descriptionError.ts';

// The server revision belongs to the loaded view, never to an exported project.
// Pending local revisions have their own updatedAt until acknowledged.
const revisions = new WeakMap<Project, number>();
export function rememberRevision(project: Project, rev: number | undefined): void {
  if (rev !== undefined) revisions.set(project, rev);
}

export function sameRevision(base: Project, current: Project, rev = revisions.get(current)): boolean {
  const loaded = revisions.get(base);
  return base.id === current.id && base.updatedAt === current.updatedAt &&
    (loaded === undefined || rev === undefined || loaded === rev);
}

export function checkRevision(base: Project, current: Project, rev = revisions.get(current)): void {
  if (!sameRevision(base, current, rev)) {
    throw new DescriptionError('Projects changed. Copy your draft, then cancel and reopen the editor.');
  }
}
