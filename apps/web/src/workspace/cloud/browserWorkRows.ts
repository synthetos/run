import { builtinMaterial } from '@synthetos/library';
import type { StoredBinding } from '../storage.ts';
import { toolDisplayName } from '../tools/displayName.ts';
import { canonical, type CloudCache } from './cloudCache.ts';
import { toRecords, type LibraryRecord } from './libraryRecords.ts';
import type { AccountContent } from './recordReaders.ts';

export interface BrowserWorkRow {
  readonly kind: 'tool' | 'material' | 'machine' | 'project';
  readonly id: string;
  readonly name: string;
  readonly changed: string;
  readonly hidden?: boolean;
  readonly content: AccountContent;
}

function changed(content: AccountContent): string {
  if (!('createdAt' in content)) return 'Unknown';
  const date = new Date('updatedAt' in content ? content.updatedAt : content.createdAt);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  const label = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return 'updatedAt' in content ? label : `Created ${label}`;
}

/** Read the browser originals before account overlays. An equal account row is no proof of a copy. */
export function browserWorkRows(bindings: readonly StoredBinding[], projects: readonly LibraryRecord[], cache: CloudCache): BrowserWorkRow[] {
  const occupied = new Set([...cache.records, ...cache.pending].map(r => r.kind + '/' + r.id));
  const local = bindings.flatMap(binding => toRecords(binding.name, binding.local()));
  const rows: BrowserWorkRow[] = [];
  for (const { kind, id, content } of [...local, ...projects]) {
    if (kind === 'setup' || !('name' in content)) continue;
    if (kind === 'material') {
      const builtin = builtinMaterial(id);
      if (builtin !== undefined && canonical(builtin) === canonical(content)) continue;
    }
    const name = 'geometry' in content ? toolDisplayName(content) : content.name;
    rows.push({ kind, id, name, hidden: occupied.has(kind + '/' + id), changed: changed(content), content });
  }
  return rows;
}
