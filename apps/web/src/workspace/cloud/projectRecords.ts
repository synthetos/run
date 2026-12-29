import { readProject, type Project } from '@synthetos/library';
import { checkRevision } from '../../projects/projectRevision.ts';
import type { ProjectRecordStore } from '../../projects/blobStore.ts';
import { accountKey, accountPrefix, isBrowserKey, ownBlobIds, readAccountBlob } from './projectStorageKeys.ts';
import type { RecordStore } from '../storage.ts';
import type { CloudCache } from './cloudCache.ts';
import { enqueue, visibleRecords } from './syncQueue.ts';
import { downloadKey, fileSignature } from './projectAvailability.ts';
import { refusal } from './recordReaders.ts';

export interface ProjectRecordsOptions {
  subject: string; records: RecordStore; cache: CloudCache;
  offline?(): boolean;
  active(): boolean; change(): void; notice(message: string): void; persist(): boolean | Promise<boolean>;
}
/** Keep revisions for later writes, but only display this subject's drafts during fallback. */
function projectView(cache: CloudCache, offline = false) {
  return visibleRecords(offline ? { ...cache, records: [] } : cache).filter(r => r.kind === 'project');
}

// After fallback only existing account drafts can still write to the account queue.
async function browserProject(options: ProjectRecordsOptions, known: Set<string>, id: string): Promise<boolean> {
  if (known.has(id) || !isBrowserKey(id)) return false;
  if (options.offline?.()) return await options.records.get('projects', accountKey(options.subject, id)) === undefined;
  return await options.records.get('projects', id) !== undefined;
}

function revisionOf(cache: CloudCache, id: string): number | undefined {
  if (cache.pending.some(p => p.kind === 'project' && p.id === id)) return undefined;
  return cache.records.find(r => r.kind === 'project' && r.id === id)?.rev;
}

function verifyHead(cache: CloudCache, base: Project): void {
  const head = projectView(cache).find(p => p.id === base.id);
  if (!head) throw new Error('That project no longer exists.');
  checkRevision(base, head.content as Project, revisionOf(cache, base.id));
}

// The IndexedDB write may yield to an incoming account revision. Do not
// let its recovery copy mask that newer revision after a conflict.
function queueProject(options: ProjectRecordsOptions, key: string, value: Project, base?: Project | null): Promise<boolean> {
  const { cache, records } = options;
  if (base && cache.records.some(r => r.kind === 'project' && r.id === base.id)) {
    try { verifyHead(cache, base); }
    catch (error) {
      return records.get('projects', key).then(async stored => {
        if ((stored as Project | undefined)?.updatedAt === value.updatedAt) await records.delete('projects', key);
        throw error;
      });
    }
  }
  enqueue(cache, 'project', value.id, value);
  return Promise.resolve(options.persist());
}

async function listedProjects(options: ProjectRecordsOptions, known: Set<string>): Promise<Map<string, Project>> {
  const result = new Map<string, Project>();
  const { records, cache } = options;
  const prefix = accountPrefix(options.subject);
  for (const id of await records.keys('projects')) {
    if (!isBrowserKey(id)) continue;
    const value = await records.get('projects', id);
    if (!known.has(id)) result.set(id, value as Project);
  }
  for (const r of projectView(cache, options.offline?.())) result.set(r.id, r.content as Project);
  for (const key of await records.keys('projects')) if (key.startsWith(prefix)) {
    const value = await records.get('projects', key) as Project;
    result.set(value.id, value);
  }
  return result;
}

/** Account metadata lives in its cache; account bytes and refused drafts are isolated by subject in IndexedDB. */
export function projectRecords(options: ProjectRecordsOptions): ProjectRecordStore {
  const { records, cache } = options;
  // A new ZIP needs its own browser bytes even if the account already holds that hash.
  const browserContent = (id: string) => options.offline?.() && /^content\/[a-f0-9]{64}$/.test(id);
  const projects = () => listedProjects(options, accountIds());
  const key = (id: string) => accountKey(options.subject, id);
  const active = () => { if (!options.active()) throw new Error('This account session has ended.'); };
  const accountIds = () => new Set([...cache.records, ...cache.pending].filter(r => r.kind === 'project').map(r => r.id));
  async function putProject(id: string, value: unknown, base?: Project | null): Promise<void> {
    const read = readProject(value);
    const local = await browserProject(options, accountIds(), id);
    active();
    if (local) await records.put('projects', id, value);
    else {
      // A late write may finish after sign-out. Its draft stays in this account, never in the next UI.
      await records.put('projects', key(id), value);
      active();
      if (read.ok) {
        await queueProject(options, key(id), read.value, base);
        active();
        await records.put('projects', downloadKey(options.subject, id), fileSignature(read.value));
        active();
        if (await options.persist()) await records.delete('projects', key(id));
      }
    }
    active();
    if (!read.ok) options.notice(refusal('project', value)!);
    options.change();
  }
  return {
    revision: id => revisionOf(cache, id), putProject,
    async deleteProject(base) {
      if (accountIds().has(base.id)) verifyHead(cache, base);
      await this.delete('projects', base.id);
    },
    get persistent() { return records.persistent; },
    async keys(kind) {
      active();
      const ids = kind === 'projects' ? [...(await projects()).keys()] : ownBlobIds(await records.keys(kind), options.subject);
      active();
      // ZIP imports must still treat hidden account IDs as occupied.
      return kind === 'projects' && options.offline?.() ? [...new Set([...ids, ...accountIds()])] : ids;
    },
    async get(kind, id) {
      active();
      if (kind === 'projects') { const value = (await projects()).get(id); active(); return value; }
      if (browserContent(id)) return undefined;
      return readAccountBlob(records, { subject: options.subject, id, fallback: isBrowserKey(id) }, active);
    },
    // Only the draft API may use the browser's reserved aside namespace, never a project blob id.
    readAside(id) { return readAccountBlob(records, { subject: options.subject, id: `aside/${id}`, fallback: isBrowserKey(id) }, active); },
    async put(kind, id, value) {
      active();
      if (kind === 'projects') await putProject(id, value);
      else { await records.put(kind, browserContent(id) ? id : key(id), value); active(); }
    },
    async putBlob(projectId, blobId, blob) {
      active(); const local = await browserProject(options, accountIds(), projectId); active();
      if (local && !isBrowserKey(blobId)) throw new Error('A browser blob id cannot name a storage namespace.');
      await records.put('blobs', local ? blobId : key(blobId), blob); active();
    },
    async delete(kind, id) {
      active();
      // Blobs can be shared by the local original and a conflict copy. Account GC runs after archive.
      if (kind === 'blobs') return;
      if (accountIds().has(id)) { enqueue(cache, 'project', id, null); await options.persist(); }
      else if (isBrowserKey(id)) await records.delete('projects', id);
      active(); await records.delete('projects', key(id));
      active(); options.change();
    },
  };
}
