import { protectedMachine } from './opaqueMachines.ts';
import type { SeedTool } from '../librarySeed.ts';
import { toolDisplayName } from '../tools/displayName.ts';
import type { StoredBinding } from '../storage.ts';
import { canonical, type CloudCache } from './cloudCache.ts';
import { accountTools, fromRecords, toRecords, type LibraryRecord } from './libraryRecords.ts';
import { refusal, validContent } from './recordReaders.ts';
import { enqueue, visibleRecords } from './syncQueue.ts';

export interface BindingHooks { persist(): boolean | Promise<boolean>; change(): void; notice(message: string): void }
/** The machines this browser holds that the account does not: shown beside the account's, never uploaded. */
export function machineLocals(binding: StoredBinding, cache: CloudCache): unknown[] {
  const local = binding.local();
  if (!Array.isArray(local)) return [];
  const known = new Set([...cache.records, ...cache.pending].filter(r => r.kind === 'machine').map(r => r.id));
  return local.filter((m: { id: string }) => !protectedMachine(cache, m.id) && (!known.has(m.id) || !validContent('machine', m)));
}
export function showBindings(bindings: readonly StoredBinding[], cache: CloudCache): string[] {
  const notices: string[] = [];
  const records = visibleRecords(cache);
  for (const b of bindings) {
    if (b.name !== 'tools.v2') {
      b.show(fromRecords(b.name, records, b.name === 'machines' ? machineLocals(b, cache) : []));
      continue;
    }
    const { rows, unassigned } = accountTools(records);
    b.show(rows);
    for (const tool of unassigned) {
      notices.push(`${toolDisplayName(tool)} — No free tool number (T1–T999). Free one to use this tool.`);
    }
    for (const { number, tool } of rows) {
      const requested = tool.firmwareSlot?.t;
      if (requested && number !== requested) notices.push(`${toolDisplayName(tool)} now uses T${number} in this browser. T${requested} was already taken.`);
    }
  }
  return notices;
}
function retainMachines(binding: StoredBinding, next: unknown, cache: CloudCache, hooks: BindingHooks): Set<string> {
  const kept = new Set<string>();
  if (binding.name !== 'machines' || !Array.isArray(next)) return kept;
  const existing = new Set([...cache.records, ...cache.pending].filter(r => r.kind === 'machine').map(r => r.id));
  const previous = binding.local();
  const localIds = new Set(Array.isArray(previous) ? previous.map((m: { id: string }) => m.id) : []);
  const retained = next.filter((m: { id: string }) => {
    const issue = refusal('machine', m);
    if (issue !== null) hooks.notice(issue);
    if (issue === null && (existing.has(m.id) || !localIds.has(m.id))) return false;
    kept.add(m.id); return true;
  });
  const originals = Array.isArray(previous) ? previous.filter((m: { id: string }) => existing.has(m.id) && !kept.has(m.id)) : [];
  binding.keepLocal([...originals, ...retained]);
  return kept;
}
// A different display number resolves a collision locally. Only an explicit
// change to that number should alter the account slot on the next edit.
function uploadContent(record: LibraryRecord, previous: unknown) {
  if (record.kind !== 'tool' || !Array.isArray(previous) || !('geometry' in record.content)) return record.content;
  const prior = (previous as SeedTool[]).find(entry => entry.tool.id === record.id);
  const slot = prior?.tool.firmwareSlot;
  if (!prior || !slot || prior.number === slot.t || prior.number !== record.content.firmwareSlot?.t) return record.content;
  return { ...record.content, firmwareSlot: { ...record.content.firmwareSlot, t: slot.t } };
}
export function connectBindings(bindings: readonly StoredBinding[], cache: CloudCache, hooks: BindingHooks): void {
  for (const binding of bindings) binding.connect((next, previous) => {
    const retained = retainMachines(binding, next, cache, hooks);
    const before = toRecords(binding.name, previous, true);
    const after = toRecords(binding.name, next, true);
    for (const record of after) if (!retained.has(record.id) && !before.some(old => old.id === record.id && canonical(old.content) === canonical(record.content))) enqueue(cache, record.kind, record.id, uploadContent(record, previous));
    for (const record of before) if (!retained.has(record.id) && !after.some(r => r.id === record.id)) enqueue(cache, record.kind, record.id, null);
    const saved = hooks.persist(); hooks.change();
    // The synchronous binding reports acceptance. The runner waits for
    // durable storage before sending and owns the pending/retry status.
    return saved !== false;
  });
}
