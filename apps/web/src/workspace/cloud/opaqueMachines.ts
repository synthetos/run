import type { CloudCache } from './cloudCache.ts';

// Preserve the original envelopes under the same storage lock. Never expose
// unrecognised content (or an edit to it) to the machine list or sync queue.
type Row = Pick<CloudCache['pending'][number], 'id' | 'kind'>;
type Opaque = Pick<CloudCache, 'records' | 'pending'> & { ids: Set<string> };
const matches = (ids: Set<string>, r: Row) => r.kind === 'machine' && ids.has(r.id);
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
  const hidden = (before?.raw === raw ? before : snapshots.get(decode(raw)))?.hidden;
  if (!hidden) return { next, stored: next, hidden };
  if (next.pending.some(r => matches(hidden.ids, r))) throw Error('Cannot replace an unreadable profile');
  const visible = exclude(next, hidden);
  const stored = { ...visible, records: [...visible.records, ...hidden.records], pending: [...visible.pending, ...hidden.pending] };
  return { next: visible, stored, hidden };
}

export function rememberHidden(cache: CloudCache, raw: string, hidden?: Opaque): void {
  snapshots.set(cache, hidden ? { raw, hidden } : { raw });
}
