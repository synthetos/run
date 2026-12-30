import { hiddenSetup, newerMachines, partition, protectedMerge, rememberHidden } from './opaqueMachines.ts';
import { reconcile, remember } from './cacheMerge.ts';
import { isRecordKind, RECORD_READERS } from './recordReaders.ts';
import type { CloudRecord, RecordKind } from '@synthetos/contracts';
import type { StorageLike } from '../storage.ts';
import { isRecordId } from './recordId.ts';
export interface PendingWrite { readonly cleanup?: true; readonly token: string; readonly kind: RecordKind; readonly id: string; readonly parent: number | null; readonly content: unknown | null }
export interface CloudCache { v: 1; records: CloudRecord[]; pending: PendingWrite[]; imports: Record<string, string>; fileDeletes?: string[] }
export const emptyCache = (): CloudCache => ({ v: 1, records: [], pending: [], imports: {} });
export const cacheKey = (subject: string): string => `run.cloud-cache.${subject}`;
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const kind = isRecordKind;
const id = isRecordId;
const rev = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const content = (ids: Set<string>, k: RecordKind, v: unknown, recordId: string): boolean => {
  const parsed = RECORD_READERS[k](v);
  if (parsed.ok) return parsed.value.id === recordId;
  if (!object(v) || v['id'] !== recordId || (k === 'machine' && typeof v['templateId'] !== 'string')) return false;
  ids.add(k + ':' + recordId);
  return true;
};
function validCache(c: unknown, ids: Set<string>): c is CloudCache {
  return object(c) && (c['fileDeletes'] === undefined || (Array.isArray(c['fileDeletes']) && c['fileDeletes'].every(h => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)))) && c['v'] === 1 && object(c['imports']) && Object.values(c['imports']).every(id)
    && Array.isArray(c['records']) && c['records'].every((r: unknown) => object(r) && kind(r['kind']) && id(r['id']) && rev(r['rev']) && (r['archivedAt'] === null || typeof r['archivedAt'] === 'number') && typeof r['sha256'] === 'string' && content(ids, r['kind'], r['content'], r['id']))
    && Array.isArray(c['pending']) && c['pending'].every((p: unknown) => object(p) && (p['cleanup'] === undefined || (p['cleanup'] === true && p['kind'] === 'tool' && typeof p['id'] === 'string' && p['id'].startsWith('seed.') && p['content'] !== null)) && typeof p['token'] === 'string' && kind(p['kind']) && id(p['id']) && (p['parent'] === null || rev(p['parent'])) && (p['content'] === null || content(ids, p['kind'], p['content'], p['id'])));
}
function decode(raw: string | null): CloudCache {
  try { return parseCache(raw); } catch { return emptyCache(); }
}
function parseCache(raw: string | null): CloudCache {
  if (raw === null) return emptyCache();
  const { consent: _consent, importSource: _source, ...cache } = JSON.parse(raw) as CloudCache & { consent?: unknown; importSource?: unknown };
  const ids = new Set<string>();
  if (!validCache(cache, ids)) throw Error('Invalid stored queue');
  return partition(cache, ids, raw);
}
export function readCache(storage: StorageLike | null, subject: string): CloudCache {
  try {
    const raw = storage?.getItem(cacheKey(subject)) ?? null;
    const cache = decode(raw);
    remember(cache, raw, new Set(cache.pending.map(p => p.token)));
    return cache;
  } catch { return emptyCache(); }
}
export type SaveResult = boolean | Promise<boolean>;

/** Only the synchronous read/merge/write runs inside the lock. A refused lock
 * is a failed save, never permission to race an unlocked writer. */
export function withCacheLock(subject: string, write: () => boolean): SaveResult {
  try {
    const locks = globalThis.window?.navigator?.locks;
    if (!locks) return write();
    return locks.request(cacheKey(subject), write).catch(() => false);
  } catch { return false; }
}

export function saveCache(storage: StorageLike | null, subject: string, cache: CloudCache): SaveResult {
  return withCacheLock(subject, () => saveUnderLock(storage, subject, cache));
}

export function saveUnderLock(storage: StorageLike | null, subject: string, cache: CloudCache): boolean {
  try {
    if (!storage) return false;
    const key = cacheKey(subject);
    const source = storage.getItem(key);
    const merged = reconcile(cache, source, decode);
    const { next, stored, hidden, dropped } = protectedMerge(cache, source, merged.next, decode);
    const raw = JSON.stringify(stored);
    storage.setItem(key, raw);
    Object.assign(cache, next);
    rememberHidden(cache, raw, hidden, dropped);
    remember(cache, raw, merged.incoming);
    return true;
  } catch { return false; }
}

export function watchCache(storage: StorageLike | null, subject: string, cache: CloudCache, changed: () => void): () => void {
  if (!storage || typeof window === 'undefined' || !window.addEventListener) return () => {};
  const key = cacheKey(subject);
  const listener = (event: StorageEvent) => {
    if (event.key !== key || (event.storageArea && event.storageArea !== storage)) return;
    try {
      const raw = storage.getItem(key);
      if (raw === null) return;
      parseCache(raw); // Ignore corrupt event data rather than dropping pending changes.
      const merged = reconcile(cache, raw, decode);
      const { next, hidden, dropped } = protectedMerge(cache, raw, merged.next, decode);
      const same = JSON.stringify(cache) === JSON.stringify(next);
      const before = JSON.stringify([newerMachines(cache), hiddenSetup(cache)]);
      Object.assign(cache, next);
      rememberHidden(cache, raw, hidden, dropped);
      remember(cache, raw, merged.incoming);
      if (same && before === JSON.stringify([newerMachines(cache), hiddenSetup(cache)])) return;
    } catch { return; }
    changed();
  };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}
/** Stable content hashing ignores object insertion order but preserves array order. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export async function contentHash(value: unknown): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(value))))].map(b => b.toString(16).padStart(2, '0')).join('');
}
