import { toolCopyAllocator } from './copyToolNumber.ts';
import type { Tool } from '@synthetos/library';
import { cleanSeedTool } from '../tools/cleanSeedTool.ts';
import type { CloudCache, PendingWrite } from './cloudCache.ts';
import { browserCopy } from './browserCopy.ts';
import { validContent } from './recordReaders.ts';

// Snapshots stay in this page. A token missing from storage since our last
// read has already been consumed or superseded. Never submit it again.
interface Snapshot { raw: string | null; foreign: Set<string> }
const snapshots = new WeakMap<CloudCache, Snapshot>();
export function remember(cache: CloudCache, raw: string | null, foreign = new Set<string>()): void {
  snapshots.set(cache, { raw, foreign });
}

const key = (row: { kind: string; id: string }) => row.kind + ':' + row.id;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function conflict(previous: PendingWrite, next: PendingWrite | undefined, allocate: (tool: Tool) => Tool): PendingWrite | undefined {
  if (previous.cleanup || previous.kind === 'setup' || previous.content === null || same(previous.content, next?.content)) return;
  if (!validContent(previous.kind, previous.content)) throw Error('Invalid pending record');
  // A seed migration rewrites the same pending edit, even when another tab authored it.
  if (next && previous.kind === 'tool' && same(cleanSeedTool(previous.content as Tool), next.content)) return;
  const id = 'copy-' + crypto.randomUUID();
  const copy = browserCopy(previous.content, id);
  const content = previous.kind === 'tool' ? allocate(copy as Tool) : copy;
  if (!validContent(previous.kind, content)) throw Error('Invalid conflict copy');
  return { kind: previous.kind, id, content, parent: null, token: crypto.randomUUID() };
}

function retainRemote(local: CloudCache, remote: CloudCache, base: CloudCache, foreign: Set<string>) {
  const previous = new Map(base.pending.map(p => [p.token, p]));
  const current = new Map(local.pending.map(p => [key(p), p]));
  const merged = new Map<string, PendingWrite>();
  const incoming = new Set<string>();
  for (const other of remote.pending) {
    const next = current.get(key(other));
    const known = previous.has(other.token);
    if (known && !next) continue; // This tab consumed the exact token.
    if (known && next?.token !== other.token && !foreign.has(other.token)) continue;
    merged.set(key(other), other);
    if (!known || foreign.has(other.token)) incoming.add(other.token);
  }
  return { merged, incoming, previous };
}

function mergePending(local: CloudCache, remote: CloudCache, base: CloudCache, foreign: Set<string>) {
  const { merged, incoming, previous } = retainRemote(local, remote, base, foreign);
  let allocate: ReturnType<typeof toolCopyAllocator> | undefined;
  for (const next of local.pending) {
    const old = previous.get(next.token);
    const other = merged.get(key(next));
    if (old) {
      if (other?.token === next.token && !same(old, next)) merged.set(key(next), next);
      continue;
    }
    if (other && other.token !== next.token) {
      if (next.cleanup) continue;
      const copy = conflict(other, next, allocate ??= toolCopyAllocator(local, remote));
      if (copy) merged.set(key(copy), copy);
      incoming.delete(other.token);
    }
    merged.set(key(next), next);
  }
  return { pending: [...merged.values()], incoming };
}

function mergeRecords(local: CloudCache, remote: CloudCache, base: CloudCache) {
  const records = new Map(local.records.map(r => [key(r), r]));
  const prior = new Map(base.records.map(r => [key(r), r]));
  for (const row of remote.records) {
    const current = records.get(key(row));
    if (same(prior.get(key(row)), row)) continue;
    if (!current || row.rev > current.rev || (row.rev === current.rev && row.archivedAt !== null)) records.set(key(row), row);
  }
  return [...records.values()];
}

function mergeExtras(local: CloudCache, remote: CloudCache, base: CloudCache) {
  const imports = { ...remote.imports };
  for (const [id, target] of Object.entries(local.imports)) if (base.imports[id] !== target) imports[id] = target;
  const files = new Set(remote.fileDeletes);
  for (const hash of base.fileDeletes ?? []) if (!local.fileDeletes?.includes(hash)) files.delete(hash);
  for (const hash of local.fileDeletes ?? []) if (!base.fileDeletes?.includes(hash)) files.add(hash);
  return { imports, ...(files.size || local.fileDeletes || remote.fileDeletes ? { fileDeletes: [...files] } : {}) };
}

export function reconcile(cache: CloudCache, raw: string | null, decode: (raw: string | null) => CloudCache) {
  const snapshot = snapshots.get(cache);
  // Usual single-tab case. No remote changes or foreign pending edits.
  if (snapshot && raw === snapshot.raw && !snapshot.foreign.size) return { next: cache, incoming: new Set<string>() };
  const base = decode(snapshot?.raw ?? null);
  const remote = decode(raw);
  const { pending, incoming } = mergePending(cache, remote, base, snapshot?.foreign ?? new Set());
  const records = mergeRecords(cache, remote, base);
  const next = { ...cache, records, pending, ...mergeExtras(cache, remote, base) };
  return { next, incoming };
}
