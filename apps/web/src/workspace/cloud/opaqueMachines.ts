import { conflict } from './cacheMerge.ts';
import { toolCopyAllocator } from './copyToolNumber.ts';
import { NEWER_RECORD, refusal, validContent } from './recordReaders.ts';
import type { CloudCache } from './cloudCache.ts';

// Preserve the original envelopes under the same storage lock. Never expose
// unrecognised content (or an edit to it) to the machine list or sync queue.
type Row = Pick<CloudCache['pending'][number], 'id' | 'kind'>;
type Opaque = Pick<CloudCache, 'records' | 'pending'> & { ids: Set<string> };
const key = (r: Row) => r.kind + ':' + r.id;
const matches = (ids: Set<string>, r: Row) => ids.has(key(r));
const snapshots = new WeakMap<CloudCache, { raw: string | null; hidden?: Opaque }>();

const notices = new WeakMap<CloudCache, (message: string) => void>();
export function onDroppedEdit(cache: CloudCache, notice: (message: string) => void): void {
  notices.set(cache, notice);
}

export function hiddenSetup(cache: CloudCache): boolean {
  return snapshots.get(cache)?.hidden?.records.some(r => r.kind === 'setup' && r.archivedAt === null) === true ||
    snapshots.get(cache)?.hidden?.pending.some(r => r.kind === 'setup' && r.content !== null) === true;
}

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
  if (!hidden) return { next, stored: next, hidden, dropped: undefined };
  const visible = exclude(next, hidden);
  // Use the ordinary conflict policy: a new id and no parent revision.
  // A stale deletion cannot delete a newer record. Setup is a singleton.
  let dropped: string | undefined;
  const blocked = next.pending.filter(r => matches(hidden.ids, r));
  if (blocked.length) {
    const allocate = toolCopyAllocator(next);
    for (const edit of blocked) {
      const copy = conflict(edit, undefined, allocate);
      if (copy) visible.pending.push(copy);
      else if (!edit.cleanup) dropped = edit.content === null
        ? 'This ' + edit.kind + ' changed elsewhere. It was not deleted.' : 'The account version was kept.';
    }
  }
  const stored = { ...visible, records: [...visible.records, ...hidden.records], pending: [...visible.pending, ...hidden.pending] };
  return { next: visible, stored, hidden, dropped };
}

export function rememberHidden(cache: CloudCache, raw: string, hidden?: Opaque, dropped?: string): void {
  snapshots.set(cache, hidden ? { raw, hidden } : { raw });
  if (dropped) notices.get(cache)?.(dropped);
}

// A refresh can bring in a newer account head before a storage event.
function withNewHeads(prior: Opaque | undefined, cache: CloudCache): Opaque | undefined {
  const records = new Map(prior?.records.map(r => [key(r), r]));
  const pending = prior?.pending ?? [];
  for (const row of cache.records) {
    if (row.kind !== 'machine' && row.kind !== 'setup' && !prior?.ids.has(key(row))) continue;
    const id = key(row);
    if (row.rev <= (records.get(id)?.rev ?? 0)) continue;
    if (validContent(row.kind, row.content)) records.delete(id);
    else records.set(id, row);
  }
  return keepPending(records, pending, cache);
}

// Never drop a newer client's unsent edit along with a superseded head.
function keepPending(records: Map<string, CloudCache['records'][number]>, pending: Opaque['pending'], cache: CloudCache): Opaque | undefined {
  const ids = new Set([...records.keys(), ...pending.map(key)]);
  for (const row of cache.records) if (ids.has(key(row)) && !records.has(key(row))) records.set(key(row), row);
  return ids.size ? { ids, records: [...records.values()], pending } : undefined;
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
      const issue = refusal('machine', row.content);
      if (issue && issue !== NEWER_RECORD) continue;
      const name = (row.content as { name?: unknown }).name;
      names.set(row.id, typeof name === 'string' && name.trim() ? name : row.id);
    }
  }
  return [...names].map(([id, name]) => ({ id, name }));
}
