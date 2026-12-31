import {
  builtinMaterial, readFork, readMachine, readMaterial, readTool, resolveFork,
  type LibraryFork, type MachineProfile, type Material, type Tool,
} from '@synthetos/library';
import { browserCopy } from './cloud/browserCopy.ts';
import { canonical } from './canonical.ts';
import type { SeedTool } from './librarySeed.ts';
import { toolDisplayName } from './tools/displayName.ts';
import { spareToolNumber } from './tools/freeNumber.ts';
import { isSample,withoutSamples } from './tools/samples.ts';
import { LIBRARY_NAMES } from './cloud/libraryRecords.ts';
import { isObject, readStored, storedBinding } from './storage.ts';

export interface Library {
  machines: readonly MachineProfile[];
  tools: readonly SeedTool[];
  materials: readonly Material[];
  forks: readonly LibraryFork[];
}
type Status = 'new' | 'same' | 'different' | 'invalid';
interface Row { name: string; kind: string; status: Status; detail: string }
export interface Preview { rows: Row[]; next: Library; counts: Record<Status, number> }
type Group = keyof Library;
const groups: Record<Group, string> = { machines: 'Machine', tools: 'Tool', materials: 'Material', forks: 'Material copy' };
const format = 'run-library';
const invalid = 'Choose a Run Library JSON file.';

export function exportLibrary(library: Library): string {
  return JSON.stringify({ format, formatVersion: 1, exportedAt: new Date().toISOString(),
    machines: library.machines, tools: withoutSamples(library.tools),
    materials: library.materials, forks: library.forks });
}

/** A second tab may have saved since this page loaded. Never replace its newer list. */
export function staleLocalLibrary(): boolean {
  return LIBRARY_NAMES.some(name => {
    const disk = readStored(name, Array.isArray);
    return disk !== null && JSON.stringify(disk) !== JSON.stringify(storedBinding(name)?.local());
  });
}

function parse(text: string): Record<Group, unknown[]> {
  let file: unknown;
  try { file = JSON.parse(text); } catch { throw new Error(invalid); }
  if (!isObject(file) || file['format'] !== format) throw new Error(invalid);
  const version = file['formatVersion'];
  if (typeof version === 'number' && version > 1) throw new Error('This file needs a newer version of Run. Update Run and try again.');
  if (version !== 1 || typeof file['exportedAt'] !== 'string' || !Number.isFinite(Date.parse(file['exportedAt']))) throw new Error(invalid);
  for (const group of Object.keys(groups)) if (!Array.isArray(file[group])) throw new Error(invalid);
  return file as Record<Group, unknown[]>;
}

type Item =
  | { group: 'machines'; value: MachineProfile }
  | { group: 'tools'; value: Tool; entry: SeedTool }
  | { group: 'materials'; value: Material }
  | { group: 'forks'; value: Material; fork: LibraryFork };

function toolEntry(raw: unknown): Item {
  if (!isObject(raw)) throw new Error('Expected a tool.');
  const number = raw['number'], store = raw['store'];
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) throw new Error('Invalid T number.');
  if (store !== null && typeof store !== 'string') throw new Error('Invalid store code.');
  const read = readTool(raw['tool']);
  if (!read.ok) throw new Error(read.issues[0]?.path || 'Invalid tool.');
  return { group: 'tools', value: read.value, entry: { tool: read.value, number, store } };
}

function materialCopy(raw: unknown): Item {
  const fork = readFork(raw);
  if (!fork.ok || fork.value.kind !== 'material') throw new Error('Invalid material copy.');
  const parent = builtinMaterial(fork.value.forkOf.id);
  if (!parent) throw new Error('Missing built-in material.');
  const full = resolveFork({ ...fork.value, kind: 'material' }, parent);
  if (!full.ok) throw new Error(full.issues[0]?.path || 'Invalid material edits.');
  return { group: 'forks', value: full.value, fork: fork.value };
}

function validate(group: Group, raw: unknown): Item {
  if (group === 'tools') return toolEntry(raw);
  if (group === 'forks') return materialCopy(raw);
  if (group === 'machines') {
    const machine = readMachine(raw);
    if (!machine.ok) throw new Error(machine.issues[0]?.path || 'Invalid machine.');
    return { group, value: machine.value };
  }
  const material = readMaterial(raw);
  if (!material.ok) throw new Error(material.issues[0]?.path || 'Invalid material.');
  return { group, value: material.value };
}

function key(group: Group, id: string): string {
  return (group === 'forks' ? 'materials' : group) + '/' + id;
}

/** Compare the record we would actually save. Ignore only generated identity,
 * the standard copy suffix and a T number reassigned to avoid a collision. */
function alreadyCopied(item: Item, current: Library): boolean {
  const name = browserCopy(item.value, item.value.id).name;
  const otherCopy = (id: string) => id !== item.value.id && id.startsWith('copy-');
  switch (item.group) {
    case 'machines':
      return current.machines.some(m => otherCopy(m.id) && m.name === name &&
        canonical(m) === canonical({ ...item.value, id: m.id, name }));
    case 'materials':
      return current.materials.some(m => otherCopy(m.id) && m.name === name &&
        canonical(m) === canonical({ ...item.value, id: m.id, name }));
    case 'forks':
      return current.forks.some(f => otherCopy(f.id) && f.edits['name'] === name &&
        canonical(f) === canonical({ ...item.fork, id: f.id, edits: { ...item.fork.edits, name } }));
    case 'tools': {
      const occupied = current.tools.some(t => t.number === item.entry.number);
      return current.tools.some(({ tool, number, store }) => {
        const sameId = tool.id === item.value.id;
        if ((!sameId && !otherCopy(tool.id)) || store !== item.entry.store) return false;
        if (number !== item.entry.number && !occupied) return false;
        const expected = sameId ? { ...item.value } : { ...item.value, id: tool.id, name };
        if (number !== item.entry.number && expected.firmwareSlot) {
          expected.firmwareSlot = { ...expected.firmwareSlot, t: number };
        }
        // Sync adds this slot to browser tools that had none. Compare the
        // full slot so a different number or length offset still conflicts.
        if (!expected.firmwareSlot && tool.firmwareSlot) expected.firmwareSlot = { t: number, lengthOffset: 0 };
        return canonical(tool) === canonical(expected);
      });
    }
  }
}

function planner(current: Library) {
  const next = { machines: [...current.machines], tools: [...current.tools], materials: [...current.materials], forks: [...current.forks] };
  const numbers = new Set(current.tools.map(t => t.number));
  const seen = new Map<string, Set<string>>();
  function remember(group: Group, id: string, value: unknown): void {
    const k = key(group, id);
    if (!seen.has(k)) seen.set(k, new Set());
    seen.get(k)?.add(canonical(value));
  }
  for (const m of current.machines) remember('machines', m.id, m);
  for (const t of current.tools) remember('tools', t.tool.id, t);
  for (const m of current.materials) remember('materials', m.id, m);
  for (const f of current.forks) remember('forks', f.id, f);

  function append(item: Item, copy: boolean): string {
    const id = copy ? 'copy-' + crypto.randomUUID() : item.value.id;
    const name = copy ? browserCopy(item.value, id).name : item.value.name;
    const note = copy ? 'Keep both. Add ' + name : 'Add';
    switch (item.group) {
      case 'machines': next.machines.push({ ...item.value, id, name }); break;
      case 'materials': next.materials.push({ ...item.value, id, name }); break;
      case 'forks':
        next.forks.push(copy ? { ...item.fork, id, edits: { ...item.fork.edits, name } } : item.fork);
        break;
      case 'tools': {
        const requested = item.entry.number;
        const number = numbers.has(requested) ? spareToolNumber(n => numbers.has(n)) : requested;
        const tool = { ...item.value, id, name };
        if (number !== requested && tool.firmwareSlot) {
          if (number > 999) throw new Error('No free tool slot.');
          tool.firmwareSlot = { ...tool.firmwareSlot, t: number };
        }
        numbers.add(number);
        next.tools.push({ ...item.entry, tool, number });
        return number === requested ? note : note + ' · T' + String(requested) + ' → T' + String(number);
      }
    }
    return note;
  }

  function review(group: Group, raw: unknown): Row {
    const item = validate(group, raw);
    const id = item.value.id;
    if ((group === 'materials' || group === 'forks') && builtinMaterial(id)) throw new Error('Reserved built-in material.');
    const name = item.group === 'tools' ? toolDisplayName(item.value) : item.value.name;
    const kind = groups[group];
    // An older backup can hold the demo's end mill. The demo project brings its own.
    if (item.group === 'tools' && isSample(item.entry)) return { kind, name, status: 'same', detail: 'Skip' };
    const prior = seen.get(key(group, id));
    if (prior && (prior.has(canonical(raw)) || alreadyCopied(item, current))) return { kind, name, status: 'same', detail: 'Skip' };
    const detail = append(item, !!prior);
    remember(group, id, raw);
    return { kind, name, status: prior ? 'different' : 'new', detail };
  }
  return { next, review };
}

/** Plan against a snapshot. Nothing is published until the person confirms. */
export function previewLibrary(text: string, current: Library): Preview {
  const file = parse(text);
  const { next, review } = planner(current);
  const rows: Row[] = [];
  for (const group of Object.keys(groups) as Group[]) {
    file[group].forEach((raw, index) => {
      try { rows.push(review(group, raw)); }
      catch (error) {
        const reason = error instanceof Error ? error.message.slice(0, 120) : 'Invalid fields.';
        rows.push({ kind: groups[group], name: 'Entry ' + String(index + 1), status: 'invalid', detail: 'Skip · ' + reason });
      }
    });
  }
  const counts = { new: 0, same: 0, different: 0, invalid: 0 };
  for (const row of rows) counts[row.status]++;
  return { next, rows, counts };
}
