/**
 * The one project store of this page (projects/store.ts on this browser's
 * IndexedDB), opened on first use by whichever view or opener needs it. It
 * also registers the job persistence hook (workspace/jobModel.ts): a project
 * job changed in Run or Setup is written back into its project.
 */
import { signal } from '@preact/signals';
import { missingSource } from './jobSource.ts';
import { jobPersistence } from '../workspace/jobModel.ts';
import { browserRecordStore, type RecordStore } from '../workspace/storage.ts';
import { encodeImage, sha256Hex } from './image.ts';
import { projectsState, ProjectStore, type Project } from './store.ts';

// In memory only. A draft belongs to one project in the active account.
export const descriptionDrafts = signal(new Map<string, { base: Project; text: string }>());
export function rememberDescription(base: Project, text: string): void {
  const drafts = new Map(descriptionDrafts.peek());
  if (text === base.description) drafts.delete(base.id);
  else drafts.set(base.id, { base, text });
  descriptionDrafts.value = drafts;
}

export const projectError = signal('');
export function reportProjectError(error: unknown): void {
  projectError.value = error instanceof Error ? error.message : String(error);
}
export const projectScope = signal(0);
export function refreshProjectImages(): void { projectScope.value++; }
let store: ProjectStore | null = null;
let accountStore: ProjectStore | null = null;
let localRecords: RecordStore | null = null;
let starting: Promise<ProjectStore> | null = null;

/** Publishes the store's list to the views' signal. */
export function publishProjects(s: ProjectStore): void {
  if (!isActiveProjectStore(s)) return;
  const drafts = descriptionDrafts.peek();
  if (drafts.size) {
    const kept = new Map([...drafts].filter(([id]) => s.find(id)));
    if (kept.size !== drafts.size) descriptionDrafts.value = kept;
  }
  projectsState.value = { loaded: true, persistent: s.persistent, list: s.list };
}
export const isActiveProjectStore = (s: ProjectStore): boolean => s === (accountStore ?? store);

export function projectStore(): Promise<ProjectStore> {
  if (accountStore !== null) return Promise.resolve(accountStore);
  if (store !== null) return Promise.resolve(store);
  starting ??= (async () => {
    const records = await browserRecordStore();
    localRecords = records;
    const s = makeProjectStore(records);
    await s.load().catch(() => undefined);
    store = s;
    jobPersistence.value = (job) =>
      projectStore().then(async current => {
        const project = current.find(job.projectId!);
        if (!project || missingSource(job, project)) return false;
        await current.saveJob(job, project);
        publishProjects(current);
        return true;
      }).catch(error => { reportProjectError(error); return false; });
    publishProjects(s);
    return s;
  })();
  return starting;
}

/** Runs one change on the store and republishes the list, whatever the outcome. */
export async function withProjects<T>(fn: (s: ProjectStore) => Promise<T>): Promise<T> {
  const s = await projectStore();
  projectError.value = '';
  try {
    return await fn(s);
  } finally {
    publishProjects(s);
  }
}

export function makeProjectStore(records: RecordStore): ProjectStore {
  return new ProjectStore({ records, now: () => new Date(), newId: () => crypto.randomUUID(), hash: sha256Hex, encodeImage: f => encodeImage(f) });
}
export async function localProjectContext(): Promise<{ records: RecordStore; local: ProjectStore }> {
  await projectStore();
  return { records: localRecords!, local: store! };
}
export function activateProjectStore(next: ProjectStore | null): void {
  if (accountStore !== next) { descriptionDrafts.value = new Map(); projectError.value = ''; refreshProjectImages(); }
  accountStore = next;
  if (next !== null) publishProjects(next);
  else if (store !== null) void store.load().then(() => publishProjects(store!));
}
