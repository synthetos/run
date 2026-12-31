import { projectSetupForJob, setupDescription, type SetupRecords } from '../projects/setupForJob.ts';
import { chooseProjectSetup, type SetupChoice } from '../projects/setupChoice.ts';
import type { ProjectStore } from '../projects/store.ts';
import type { MachineProfile } from './library.ts';
import { activeJobStore, cloneJob, draftFixture, newDraftJob, reviseJob, withMachine, type Job, type JobClock, type JobFile } from './jobModel.ts';

/** Where an open request came from. */
export type OpenSource =
  | { readonly kind: 'picker' }
  | { readonly kind: 'sample' }
  | { readonly kind: 'project'; readonly projectId: string; readonly fileId: string }
  | { readonly kind: 'job'; readonly projectId: string; readonly jobId: string }
  | { readonly kind: 'reopen'; readonly hash: string };

export type OpenResult = { readonly ok: true; readonly job: Job } | { readonly ok: false; readonly reason: string };

export interface OpenDeps {
  readonly projects: () => Promise<ProjectStore>;
  readonly hash: (bytes: ArrayBuffer) => Promise<string>;
  readonly machine: () => MachineProfile | null;
  readonly clock: JobClock;
  readonly records?: () => SetupRecords;
  readonly chooseSetup?: (project: string, job: string) => Promise<SetupChoice>;
}

type Found = NonNullable<ReturnType<ProjectStore['findFile']>>;
type Refusal = Extract<OpenResult, { ok: false }>;

export function projectFile(projects: ProjectStore, projectId: string, fileId: string): Found | null {
  const project = projects.find(projectId);
  const file = project?.files.find((f) => f.id === fileId);
  return project === null || project === undefined || file === undefined ? null : { project, file };
}

function lookupFile(projects: ProjectStore, source: OpenSource, hash: string): Found | null {
  if (source.kind === 'project') return projectFile(projects, source.projectId, source.fileId);
  if (source.kind !== 'job') return projects.findFile(hash);
  const job = projects.find(source.projectId)?.jobs.find((j) => j.id === source.jobId);
  return projectFile(projects, source.projectId, job?.file?.fileId ?? '');
}

/** Only an implicit file lookup may fall back to the draft. */
export function resolveJobSource(projects: ProjectStore, source: OpenSource, file: Pick<JobFile, 'hash' | 'name' | 'size'>):
  Refusal | { ok: true; found: Found | null; ref: JobFile } {
  if (source.kind === 'reopen' && source.hash !== file.hash) return { ok: false, reason: 'The file’s bytes are not the stored version.' };
  const found = lookupFile(projects, source, file.hash);
  if ((source.kind === 'project' || source.kind === 'job') && found === null) return { ok: false, reason: 'That file is no longer in the project.' };
  if (found !== null && found.file.hash !== file.hash) return { ok: false, reason: 'The file’s bytes are not the stored version.' };
  const ref: JobFile = { projectId: found?.project.id ?? null, fileId: found?.file.id ?? null, name: file.name, hash: file.hash, size: file.size };
  return { ok: true, found, ref };
}

function newProjectJob(found: Found, ref: JobFile, deps: OpenDeps): Job {
  const previous = activeJobStore.value.value ?? newDraftJob(deps.clock);
  const base = cloneJob({ ...previous, setup: { ...previous.setup, fixture: draftFixture(previous, false) } }, deps.clock);
  const fresh = base.machine === null ? withMachine(base, deps.machine(), deps.clock) : base;
  return { ...fresh, projectId: found.project.id, name: ref.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Job', file: ref, revision: 1 };
}

export function projectJob(found: Found, source: OpenSource, ref: JobFile, deps: OpenDeps) {
  const existing = source.kind === 'job'
    ? found.project.jobs.find((j) => j.id === source.jobId)
    : found.project.jobs.find((j) => j.file?.fileId === found.file.id && j.file.hash === ref.hash);
  return { existing, job: existing ?? newProjectJob(found, ref, deps) };
}

/** Keep the no-conflict path synchronous. The opener owns cancellation checks after a prompt. */
export function planSetup(found: Found, job: Job, deps: OpenDeps) {
  const records = deps.records?.() ?? { machines: [], materials: [] };
  const resolved = projectSetupForJob(found.project, job, records, deps.clock);
  const active = activeJobStore.value.value;
  const conflict = active !== null && (active.file !== null || active.revision > 1) && projectSetupForJob(found.project, active, records, deps.clock).differs;
  const prompt = conflict ? (deps.chooseSetup ?? chooseProjectSetup)(setupDescription(resolved.job, records), setupDescription(active, records)) : null;
  return { active, resolved, prompt };
}

export function applySetup(job: Job, plan: ReturnType<typeof planSetup>, choice: SetupChoice, clock: JobClock):
  Refusal | { ok: true; job: Job; note: string } {
  const { active, resolved } = plan;
  if (activeJobStore.value.value !== active) return { ok: false, reason: 'The job changed while choosing its setup. Open the project file again.' };
  if (choice === 'cancel') return { ok: false, reason: 'Opening the project file was cancelled.' };
  if (choice === 'project') return { ok: true, job: resolved.job, note: resolved.note };
  if (active === null) return { ok: true, job, note: '' };
  const kept = reviseJob(job, { machine: active.machine, setup: active.setup, placement: active.placement }, clock);
  return { ok: true, job: kept, note: `${resolved.note} Kept this job's setup.` };
}
