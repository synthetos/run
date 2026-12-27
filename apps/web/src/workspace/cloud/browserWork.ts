import type { Tool } from '@synthetos/library';
import { toolCopyAllocator } from './copyToolNumber.ts';
import { signal } from '@preact/signals';
import { withCacheLock, contentHash, type CloudCache } from './cloudCache.ts';
import type { BrowserWorkRow } from './browserWorkRows.ts';
import type { ProjectContext } from './projectSync.ts';
import { copyLocalProject } from './copyLocalProject.ts';
import { validContent } from './recordReaders.ts';
import { accountKey } from './projectStorageKeys.ts';
import { enqueue } from './syncQueue.ts';
import { supportsAccountSync } from './syncHost.ts';

interface Session {
  cache: CloudCache;
  subject: string;
  display: string;
  projects?: ProjectContext;
  rows(): BrowserWorkRow[];
  persist(): boolean;
  allowed(): boolean;
  change(): void;
}
export interface BrowserWorkView {
  display: string;
  rows: BrowserWorkRow[];
  busy: boolean;
  confirm: boolean;
  message: string;
  copy(rows: BrowserWorkRow[]): Promise<void>;
}
export const browserWork = signal<BrowserWorkView | null>(null);
export const browserWorkReady = signal(false);
let session: Session | null = null;

export function installBrowserWork(next: Session): () => void {
  session = next;
  browserWorkReady.value = true;
  browserWork.value = null;
  return () => {
    if (session !== next) return;
    session = null;
    browserWorkReady.value = false;
    browserWork.value = null;
  };
}

function copied(cache: CloudCache, key: string): boolean {
  const id = cache.imports[key];
  return id !== undefined && (cache.pending.some(p => p.id === id && p.content !== null)
    || cache.records.some(r => r.id === id && r.archivedAt === null));
}
const keyOf = async (row: BrowserWorkRow) => row.kind + '/' + await contentHash(row.content);

/** Tools and materials stay behind the account overlay for this session. Hash them once, outside the save loop. */
export function browserLibraryCheck(rows: BrowserWorkRow[], cache: CloudCache, ready: () => void): () => boolean {
  if (!rows.length) return () => false;
  let keys: string[] | undefined;
  void Promise.all(rows.map(keyOf)).then(values => {
    keys = values;
    ready();
  }, () => { /* Keep the shortcut available so the dialog can report a storage error. */ });
  return () => keys === undefined || keys.some(key => !copied(cache, key));
}

export async function openBrowserWork(): Promise<void> {
  const current = session;
  if (!current || !supportsAccountSync() || browserWork.peek()?.busy) return;
  const copy = (rows: BrowserWorkRow[]) => copyRows(current, rows);
  browserWork.value = { display: current.display, rows: [], busy: true, confirm: false, message: 'Reading this browser…', copy };
  try {
    await current.projects?.local.load();
    if (session !== current) return;
    const rows = current.rows();
    const keys = await Promise.all(rows.map(keyOf));
    if (session !== current || browserWork.peek()?.copy !== copy) return;
    browserWork.value = { display: current.display, busy: false, confirm: false, message: '', copy,
      rows: rows.filter((_, i) => !copied(current.cache, keys[i]!)) };
  } catch {
    if (browserWork.peek()?.copy === copy) browserWork.value = { display: current.display, rows: [], busy: false, confirm: false, copy, message: 'Could not read browser storage. Allow storage and try again.' };
  }
}

function check(current: Session): void {
  if (session !== current || !current.allowed()) throw new Error('Sync is paused. Try again when sync resumes.');
}

async function prepare(current: Session, row: BrowserWorkRow, blobs: string[]) {
  check(current);
  const key = await keyOf(row);
  const id = crypto.randomUUID();
  let content: unknown = { ...row.content, id };
  if ('jobs' in row.content) {
    if (!current.projects) throw new Error('Project storage is unavailable.');
    const project = await copyLocalProject(current.projects, current.subject, row.content, id);
    blobs.push(...[...project.files, ...project.images].map(file => accountKey(current.subject, file.id)));
    content = project;
  }
  if (!validContent(row.kind, content)) throw new Error('Check the original record and try again.');
  return { key, id, kind: row.kind, content };
}

/** Publish the batch only when every source is ready and the complete queue fits in browser storage. */
function commitBatch(current: Session, staged: Awaited<ReturnType<typeof prepare>>[]): void {
  const { cache } = current;
  const next = { ...cache, imports: { ...cache.imports } };
  const allocate = toolCopyAllocator(cache);
  for (const { key, id, kind, content } of staged) {
    if (copied(next, key) || next.records.some(r => r.id === id) || next.pending.some(p => p.id === id)) {
      throw new Error('The account changed. Reopen this list and try again.');
    }
    enqueue(next, kind, id, kind === 'tool' ? allocate(content as Tool) : content, true);
    next.imports[key] = id;
  }
  const before = { pending: cache.pending, imports: cache.imports };
  cache.pending = next.pending;
  cache.imports = next.imports;
  if (!current.persist()) {
    Object.assign(cache, before);
    throw new Error('Could not save the queue. Check browser storage and try again.');
  }
}

async function copyRows(current: Session, rows: BrowserWorkRow[]): Promise<void> {
  const view = browserWork.peek();
  if (!view || view.busy || current !== session || !rows.length) return;
  browserWork.value = { ...view, busy: true, confirm: false, message: 'Preparing copies…' };
  const blobs: string[] = [];
  try {
    const staged: Awaited<ReturnType<typeof prepare>>[] = [];
    for (const row of rows) staged.push(await prepare(current, row, blobs));
    check(current);
    // Stage and roll back inside the same lock. Other edits may arrive
    // while waiting, so take the rollback snapshot only after acquisition.
    let failure: unknown;
    const saved = await withCacheLock(current.subject, () => {
      try {
        check(current);
        commitBatch(current, staged);
        return true;
      } catch (error) { failure = error; return false; }
    });
    if (!saved) throw failure ?? new Error('Could not save the queue. Check browser storage and try again.');
  } catch (error) {
    await Promise.allSettled(blobs.map(key => current.projects?.records.delete('blobs', key)));
    if (browserWork.peek()?.copy === view.copy) browserWork.value = { ...view, confirm: false,
      message: error instanceof Error ? error.message : 'Could not prepare the copy. Check the original and try again.' };
    return;
  }
  current.change();
  if (browserWork.peek()?.copy === view.copy) browserWork.value = { ...view, confirm: false,
    rows: view.rows.filter(r => !rows.includes(r)), message: 'Queued for sync. Originals stay here.' };
}
