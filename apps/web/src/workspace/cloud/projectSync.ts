import { readProject, type Project } from '@synthetos/library';
import type { FilesClient } from '../../cloud/filesClient.ts';
import { FilesError } from '../../cloud/filesClient.ts';
import { activateProjectStore, makeProjectStore, publishProjects, refreshProjectImages } from '../../projects/browserStore.ts';
import type { ProjectStore } from '../../projects/store.ts';
import type { RecordStore } from '../storage.ts';
import { type CloudCache, type PendingWrite } from './cloudCache.ts';
import type { LibraryRecord } from './libraryRecords.ts';
import { hashProjectImages, uploadProjectFiles, downloadProjectFiles } from './projectFiles.ts';
import { projectRecords } from './projectRecords.ts';
import { accountProjects, projectDownload } from './projectSyncState.ts';
import { downloadKey, fileSignature } from './projectAvailability.ts';
import { refusal } from './recordReaders.ts';
import { visibleRecords } from './syncQueue.ts';

export interface ProjectContext { records: RecordStore; local: ProjectStore; files: FilesClient }
export interface ProjectSyncOptions {
  subject: string; context: ProjectContext; cache: CloudCache; allowed(): boolean;
  persist(): boolean | Promise<boolean>; change(): void; notice(message: string): void;
}
/** Shares the library queue and lifetime. No project listing starts a file download. */
export function startProjectSync(options: ProjectSyncOptions) {
  const { context, cache } = options;
  let live = true;
  let state: 'online' | 'draining' | 'offline' = 'online';
  let showing = Promise.resolve();
  const downloads = new Set<AbortController>();
  const records = projectRecords({ ...options, records: context.records, active: () => live, offline: () => state === 'offline' });
  const store = makeProjectStore(records);
  const access = { records, files: context.files, allowed: options.allowed, active: () => live };
  const local = (): LibraryRecord[] => context.local.list.flatMap(p => {
    const read = readProject(p);
    if (!read.ok) { options.notice(refusal('project', p)!); return []; }
    return [{ kind: 'project', id: p.id, content: read.value }];
  });
  function show(): void {
    if (!live) return;
    showing = showing.then(async () => {
      if (!live) return;
      await store.load();
      if (!live) return;
      const remote = state === 'online' ? await remoteProjects(options) : [];
      if (!live) return;
      accountProjects.value = state === 'online' ? remote : [];
      activateProjectStore(store);
    }).catch(() => { if (live) options.notice('Run could not read your projects. Allow storage for this site and reload Run.'); });
  }
  async function prepare(pending: PendingWrite, signal: AbortSignal): Promise<PendingWrite> {
    if (pending.kind !== 'project' || pending.content === null) return pending;
    const project = await hashProjectImages(pending.content as Project, records);
    if (!live || signal.aborted) throw new DOMException('Sync stopped', 'AbortError');
    // Hashing can outlive this edit; an obsolete image must never start an untracked upload.
    if (!cache.pending.some(p => p.token === pending.token)) return pending;
    const next = { ...pending, content: project };
    cache.pending = cache.pending.map(p => p.token === pending.token ? next : p);
    if (!live || !(await options.persist())) throw new Error('The project queue could not be saved');
    if (!live || signal.aborted || !cache.pending.some(p => p.token === pending.token)) return next;
    const available = await uploadProjectFiles(project, access, signal);
    if (live && available) await context.records.put('projects', downloadKey(options.subject, project.id), fileSignature(project));
    return next;
  }
  async function open(id: string): Promise<void> {
    const project = store.find(id);
    if (project === null || !live || state !== 'online') return;
    const abort = new AbortController(); downloads.add(abort);
    try {
      await downloadProjectFiles(project, access, abort.signal);
      if (!live || abort.signal.aborted) return;
      await context.records.put('projects', downloadKey(options.subject, id), fileSignature(project));
      if (!live || abort.signal.aborted) return;
      accountProjects.value = accountProjects.peek().filter(value => value !== id);
      refreshProjectImages(); publishProjects(store);
    } catch (error) {
      if (live && !abort.signal.aborted) options.notice(downloadMessage(error));
      throw error;
    } finally { downloads.delete(abort); }
  }
  function stop(): void {
    if (!live) return;
    live = false;
    for (const abort of downloads) abort.abort();
    projectDownload.open = () => Promise.resolve();
    accountProjects.value = [];
    activateProjectStore(null);
  }
  function fallback(): void {
    state = 'draining';
    for (const abort of downloads) abort.abort();
    // Let in-flight writes reach the subject's queue. Never copy private blobs into the shared store.
    void store.whenIdle(() => {
      if (!live) return;
      state = 'offline';
      if (cache.pending.some(p => p.kind === 'project' && p.content !== null)) show();
      else stop();
    });
  }
  projectDownload.open = open;
  return {
    local, show, prepare, cleanup: (signal: AbortSignal) => cleanupFiles(options, () => live, signal),
    wake() { if (!options.allowed()) for (const abort of downloads) abort.abort(); },
    fallback, stop,
  };
}

async function remoteProjects({ cache, context, subject }: ProjectSyncOptions): Promise<string[]> {
  const remote: string[] = [];
  for (const r of visibleRecords(cache)) {
    if (r.kind !== 'project') continue;
    const signature = fileSignature(r.content as Project);
    const local = context.local.find(r.id);
    const saved = await context.records.get('projects', downloadKey(subject, r.id));
    if (saved !== signature && (local === null || fileSignature(local) !== signature)) remote.push(r.id);
  }
  return remote;
}

async function cleanupFiles(options: ProjectSyncOptions, active: () => boolean, signal: AbortSignal): Promise<void> {
  const { cache, context } = options;
  while (cache.fileDeletes?.length) {
    if (!active() || !options.allowed() || signal.aborted || cache.pending.length > 0) return;
    const hash = cache.fileDeletes[0]!;
    await context.files.remove(hash, signal);
    if (!active() || signal.aborted) return;
    cache.fileDeletes.shift();
    if (!(await options.persist())) throw new Error('The file cleanup queue could not be saved');
  }
}

function downloadMessage(error: unknown): string {
  if (error instanceof FilesError) {
    if (error.status === 401) return 'Your sign-in expired. Sign in again and reopen the project.';
    if (error.status === 503) return 'Account sync is unavailable. Reopen the project when the service returns.';
    if (error.status === 404) return 'A project file is missing from your account. Open the project on the original device to sync it again.';
    if (error.status === 422) return 'The download did not match the project record. Open the project again to retry.';
  }
  return 'Download paused. Check your connection and wait for sync to resume. Open the project again to retry.';
}
