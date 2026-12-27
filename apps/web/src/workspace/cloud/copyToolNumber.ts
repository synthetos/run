import type { Tool } from '@synthetos/library';
import { SEED_TOOLS, type SeedTool } from '../librarySeed.ts';
import { fromRecords, type LibraryRecord } from './libraryRecords.ts';
import type { CloudCache } from './cloudCache.ts';

/** Reserve both saved and queued slots. A copy must carry its own number
 * before it is sorted, persisted or sent to another browser. */
export function toolCopyAllocator(...caches: CloudCache[]) {
  const used = new Set(SEED_TOOLS.map(seed => seed.number));
  for (const cache of caches) {
    const tools = new Map<string, LibraryRecord>();
    for (const row of [...cache.records, ...cache.pending]) {
      if (row.kind !== 'tool' || ('archivedAt' in row && row.archivedAt !== null)) continue;
      const tool = row.content as Tool | null;
      if (!tool) continue;
      tools.set(row.id, { kind: 'tool', id: row.id, content: tool });
      if (tool.firmwareSlot) used.add(tool.firmwareSlot.t);
    }
    // Older copies can share a stored slot but already have distinct displayed numbers.
    const displayed = fromRecords('tools.v2', [...tools.values()]) as readonly SeedTool[];
    for (const entry of displayed) used.add(entry.number);
  }
  return (copy: Tool): Tool => {
    const requested = copy.firmwareSlot?.t;
    let t = requested && !used.has(requested) ? requested : 1;
    while (used.has(t)) t++;
    used.add(t);
    const { firmwareSlot, ...rest } = copy;
    if (t > 999) return rest;
    return { ...rest, firmwareSlot: { t, lengthOffset: firmwareSlot?.lengthOffset ?? 0 } };
  };
}
