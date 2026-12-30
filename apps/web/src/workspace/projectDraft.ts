import type { OpenSource } from './resolveJobSource.ts';
import type { Project } from '../projects/store.ts';
import { draftFixture, draftJobStore, newDraftJob, reviseJob, type Job, type JobClock, type JobFile } from './jobModel.ts';

/** Reopening the same draft keeps its revision. A different name still counts as a change. */
export function draftForFile(ref: JobFile, clock: JobClock, source: OpenSource['kind']): Job {
  const draft = draftJobStore.value.value ?? newDraftJob(clock);
  const sameFile = draft.file?.hash === ref.hash && draft.file.name === ref.name;
  const fixture = source === 'reopen' ? draft.setup.fixture : draftFixture(draft, source === 'sample');
  if (sameFile && fixture === draft.setup.fixture) return draft;
  const { zeroFrom, ...placement } = draft.placement;
  const clearZero = !sameFile && zeroFrom === 'machine';
  return reviseJob(draft, { ...(clearZero ? { placement: { ...placement, plannedZero:null } } : {}), file: ref, setup: { ...draft.setup, fixture } }, clock);
}

export function storedFileId(project: Project | null, job: Job): string | null {
  return project?.files.find((f) => f.hash === job.file?.hash)?.id ?? null;
}

export function savedDraft(job: Job, file: JobFile, destination: { projectId: string; fileId: string }, clock: JobClock): Job {
  const name = job.name === 'Draft setup' || job.name.startsWith('Draft setup') ? file.name.replace(/\.[^.]+$/, '') : job.name;
  return reviseJob(job, { projectId: destination.projectId, name, file: { ...file, ...destination } }, clock);
}
