import { conflict } from './cacheMerge.ts';
import { toolCopyAllocator } from './copyToolNumber.ts';
import { validContent } from './recordReaders.ts';
import type { CloudCache } from './cloudCache.ts';

// Preserve the original envelopes under the same storage lock. Never expose
// unrecognised content (or an edit to it) to the machine list or sync queue.
type Row = Pick<CloudCache['pending'][number], 'id' | 'kind'>;
type Opaque = Pick<CloudCache, 'records' | 'pending'> & { ids: Set<string> };
const key = (r: Row) => r.kind + ':' + r.id;
const matches = (ids: Set<string>, r: Row) => ids.has(key(r));
const snapshots = new WeakMap<CloudCache, { raw: string | null; hidden?: Opaque }>();

export function partition(cache: CloudCache, ids: Set<string>, raw: string | null): CloudCache {
  if (!ids.size) {
    snapshots.set(cache, { raw });
    return cache;
  }
  const hidden = { ids, records: cache.records.filter(r => matches(ids, r)), pending: cache.pending.filter(r => matches(ids, r)) };
  const visible = exclude(cache, hidden);
  snapshots.set(visible, { raw, hidden });
  return visible;
}

function exclude(cache: CloudCache, hidden: Opaque): CloudCache {
  const visible = (r: Row) => !matches(hidden.ids, r);
  return { ...cache, records: cache.records.filter(visible), pending: cache.pending.filter(visible) };
}

// A tab may still have the previous readable revision in memory when
// another tab writes a newer version. Discard that stale view on merge.
export function protectedMerge(cache: CloudCache, raw: string | null, next: CloudCache, decode: (raw: string | null) => CloudCache) {
  const before = snapshots.get(cache);
  const prior = (before?.raw === raw ? before : snapshots.get(decode(raw)))?.hidden;
  const hidden = withNewHeads(prior, next);
  if (!hidden) return { next, stored: next, hidden };
  const visible = exclude(next, hidden);
  // Use the ordinary conflict policy: a new id and no parent revision.
  // A stale deletion cannot delete a newer record. Setup is a singleton.
  const blocked = next.pending.filter(r => matches(hidden.ids, r));
  if (blocked.length) {
    const allocate = toolCopyAllocator(next);
    for (const edit of blocked) {
      const copy = conflict(edit, undefined, allocate);
      if (copy) visible.pending.push(copy);
    }
  }
  const stored = { ...visible, records: [...visible.records, ...hidden.records], pending: [...visible.pending, ...hidden.pending] };
  return { next: visible, stored, hidden };
}

export function rememberHidden(cache: CloudCache, raw: string, hidden?: Opaque): void {
  snapshots.set(cache, hidden ? { raw, hidden } : { raw });
}

// A refresh can bring in a newer account head before a storage event.
function withNewHeads(prior: Opaque | undefined, cache: CloudCache): Opaque | undefined {
  const newer = cache.records.filter(r => r.kind === 'machine' && !validContent(r.kind, r.content));
  if (!newer.length) return prior;
  const records = new Map(prior?.records.map(r => [key(r), r]));
  for (const r of newer) if ((records.get(key(r))?.rev ?? 0) < r.rev) records.set(key(r), r);
  const ids = new Set(prior?.ids);
  for (const r of newer) ids.add(key(r));
  return { ids, records: [...records.values()], pending: prior?.pending ?? [] };
}

export function protectedMachine(cache: CloudCache, id: string): boolean {
  return snapshots.get(cache)?.hidden?.ids.has('machine:' + id) === true;
}

export function newerMachines(cache: CloudCache): { id: string; name: string }[] {
  const hidden = snapshots.get(cache)?.hidden;
  if (!hidden) return [];
  const names = new Map<string, string>();
  for (const row of [...hidden.records, ...hidden.pending]) {
    if (row.kind !== 'machine') continue;
    if (row.content === null || ('archivedAt' in row && row.archivedAt !== null)) names.delete(row.id);
    else {
      const name = (row.content as { name?: unknown }).name;
      names.set(row.id, typeof name === 'string' && name.trim() ? name : row.id);
    }
  }
  return [...names].map(([id, name]) => ({ id, name }));
}
