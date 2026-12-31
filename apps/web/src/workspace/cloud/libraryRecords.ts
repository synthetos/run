export { browserCopy } from './browserCopy.ts';
import { builtinMaterial, resolveFork, type LibraryFork, type Material, type Tool, type MachineProfile } from '@synthetos/library';
import type { RecordKind } from '@synthetos/contracts';
import type { SeedTool } from '../librarySeed.ts';
import { spareToolNumber } from '../tools/freeNumber.ts';
import { withoutSamples } from '../tools/samples.ts';
import { validContent, type AccountContent } from './recordReaders.ts';
export { validContent } from './recordReaders.ts';
import { canonical } from './cloudCache.ts';
export interface LibraryRecord { readonly createdAt?: number; readonly kind: RecordKind; readonly id: string; readonly content: AccountContent }
export const LIBRARY_NAMES = ['tools.v2', 'materials.v2', 'materials.own.v1', 'machines'] as const;
/** The demo's untouched tools ship with Run. Only changed ones, forks and user-created records need an account copy. */
export function toRecords(name: string, value: unknown): LibraryRecord[] {
  if (!Array.isArray(value)) return [];
  if (name === 'machines') return value.filter(v => validContent('machine', v)).map(content => ({ kind: 'machine', id: content.id, content }));
  if (name === 'tools.v2') return withoutSamples(value as SeedTool[]).map(e => ({ kind: 'tool', id: e.tool.id, content: { ...e.tool, firmwareSlot: { t: e.number, lengthOffset: e.tool.firmwareSlot?.lengthOffset ?? 0 } } }));
  if (name === 'materials.own.v1') return (value as Material[]).map(content => ({ kind: 'material', id: content.id, content }));
  if (name !== 'materials.v2') return [];
  return (value as LibraryFork[]).flatMap(fork => {
    const parent = builtinMaterial(fork.forkOf.id);
    if (parent === undefined || fork.kind !== 'material') return [];
    const full = resolveFork(fork as LibraryFork & { kind: 'material' }, parent);
    return full.ok ? [{ kind: 'material' as const, id: full.value.id, content: full.value }] : [];
  });
}
function materialFork(material: Material): LibraryFork | null {
  const parent = material.forkOf === undefined ? undefined : builtinMaterial(material.forkOf.id);
  if (parent === undefined || parent.version !== material.forkOf?.version) return null;
  const edits = Object.fromEntries(Object.entries(material).filter(([key, value]) => !['id', 'version', 'forkOf'].includes(key) && canonical(value) !== canonical(parent[key as keyof Material])));
  return { kind: 'material', id: material.id, version: material.version, forkOf: material.forkOf, edits };
}
// For tied first revisions match the account list's ORDER BY id. Accepting
// a save moves that record to the end of the cache. Pending rows have no
// creation time yet and keep their queue order.
function creationOrder(a: LibraryRecord, b: LibraryRecord): number {
  if (a.createdAt === undefined) return b.createdAt === undefined ? 0 : 1;
  if (b.createdAt === undefined) return -1;
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function fromRecords(name: string, records: readonly LibraryRecord[], local: unknown = []): unknown {
  if (name === 'machines') {
    const machines = records.filter(r => r.kind === 'machine').map(r => r.content as MachineProfile);
    return [...(Array.isArray(local) ? local as MachineProfile[] : []).filter(m => !machines.some(a => a.id === m.id)), ...machines];
  }
  const materials = records.filter(r => r.kind === 'material').map(r => r.content as Material);
  if (name === 'materials.v2') return materials.map(materialFork).filter(fork => fork !== null);
  if (name === 'materials.own.v1') return materials.filter(material => materialFork(material) === null);
  return accountTools(records).rows;
}

export function accountTools(records: readonly LibraryRecord[]) {
  // Store SKU stays browser-only; a later slice can carry it once the record schema allows it.
  // Revisions count edits per record. Only the first revision time orders
  // different records.
  const ordered = records.filter(r => r.kind === 'tool')
    .sort(creationOrder)
    .map(r => r.content as Tool);
  // The demo's untouched tools stay in the account but never take a number from the person's own.
  const entries = withoutSamples(ordered.map(tool => ({ tool, number: tool.firmwareSlot?.t ?? 0, store: null })));
  const reserved = new Set(entries.map(e => e.number));
  const used = new Set<number>();
  const rows: SeedTool[] = [];
  const unassigned: Tool[] = [];
  for (const entry of entries) {
    let number = entry.number;
    if (number < 1 || used.has(number)) {
      number = spareToolNumber(n => reserved.has(n) || used.has(n));
      if (number > 999) {
        unassigned.push(entry.tool);
        continue;
      }
    }
    used.add(number);
    rows.push({ ...entry, number });
  }
  return { rows, unassigned };
}
