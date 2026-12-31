/**
 * Step 2's draft (spec §6.3 step 2): a machine template, a name and the bed's three sizes, turned into a machine
 * record the account accepts, bound to the connected board's id when there is one. Pure except `saveDraft`, which
 * writes through the library adapter (the same store the Machines view uses, synced to the account by the bindings).
 */
import type { MachineBed, MachineProfile } from '@synthetos/library';
import { machineStore, placeholderBed, selectedMachineStore } from '../workspace/library.ts';
import { CATALOGUE, type MachineTemplate } from '../workspace/machineDrawings.ts';

export interface MachineDraft {
  readonly edited?: Partial<Record<'name' | 'width' | 'depth' | 'thickness', boolean>>;
  readonly templateId: string;
  readonly name: string;
  readonly width: number;
  readonly depth: number;
  readonly thickness: number;
}

const BED_THICKNESS = 19;
const BED_NOTE = 'From setup: measure the bed and where its top sits below home.';

export function draftFromTemplate(t: MachineTemplate): MachineDraft {
  return { templateId: t.id, name: t.id === 'custom' ? 'My machine' : `My ${t.name}`, width: t.travel.x, depth: t.travel.y, thickness: BED_THICKNESS };
}

/** No machine chosen yet: a wrong default does harm (its bed and travel), so nothing is preselected. */
export const NO_TEMPLATE = '';

export function emptyDraft(): MachineDraft {
  return { templateId: NO_TEMPLATE, name: '', width: Number.NaN, depth: Number.NaN, thickness: Number.NaN };
}

export function draftFromMachine(m: MachineProfile): MachineDraft {
  const bed = m.bed ?? placeholderBed(m);
  return { templateId: m.templateId, name: m.name, width: bed.width, depth: bed.depth, thickness: bed.thickness,
    ...(bed.source.kind === 'placeholder' ? {} : { edited: { width: true, depth: true } }) };
}

export function changeTemplate(d: MachineDraft, next: MachineTemplate): MachineDraft {
  if (d.templateId === NO_TEMPLATE) return firstTemplate(d, next);
  const old = templateOf(d.templateId);
  const width = d.edited?.width === true || d.width !== old.travel.x;
  const depth = d.edited?.depth === true || d.depth !== old.travel.y;
  const name = d.edited?.name === true || d.name !== draftFromTemplate(old).name;
  return { ...d, templateId: next.id, edited: { ...d.edited, width, depth, name },
    name: name ? d.name : draftFromTemplate(next).name,
    width: width ? d.width : next.travel.x, depth: depth ? d.depth : next.travel.y };
}

/** The first pick fills what the person has not typed. */
function firstTemplate(d: MachineDraft, next: MachineTemplate): MachineDraft {
  const t = draftFromTemplate(next);
  const typed = d.edited ?? {};
  return { templateId: t.templateId, edited: typed, name: typed.name === true ? d.name : t.name,
    width: typed.width === true ? d.width : t.width, depth: typed.depth === true ? d.depth : t.depth, thickness: typed.thickness === true ? d.thickness : t.thickness };
}

function profileForTemplate(base: MachineProfile, next: MachineTemplate): MachineProfile {
  if (base.templateId === next.id) return base;
  const old = templateOf(base.templateId);
  const axis = (k: keyof MachineProfile['travel']): number =>
    base.travel[k] === old.travel[k] ? next.travel[k] : base.travel[k];
  const travel = { x: axis('x'), y: axis('y'), z: axis('z') };
  const drive = base.drive === old.drive ? next.drive : base.drive;
  const bed = base.bed;
  if (bed?.source.kind !== 'placeholder' || bed.toMachine.z !== -base.travel.z) return { ...base, drive, travel };
  return { ...base, drive, travel, bed: { ...bed, toMachine: { ...bed.toMachine, z: -travel.z } } };
}

export const MIN_BED_MM = 1;
const validSize = (n: number): boolean => Number.isFinite(n) && n >= MIN_BED_MM;

export function draftValid(d: MachineDraft): boolean {
  return d.templateId !== NO_TEMPLATE && d.name.trim() !== '' && validSize(d.width) && validSize(d.depth) && validSize(d.thickness);
}

function templateOf(id: string): MachineTemplate {
  return CATALOGUE.find((t) => t.id === id) ?? (CATALOGUE[CATALOGUE.length - 1] as MachineTemplate);
}

/** The draft's bed over the machine's: a bed someone measured keeps its provenance while its sizes stand. */
function bedFor(d: MachineDraft, previous: MachineBed | undefined, travel: MachineProfile['travel'], at: string): MachineBed {
  const kept = previous !== undefined && previous.width === d.width && previous.depth === d.depth && previous.thickness === d.thickness;
  const source = kept && previous !== undefined ? previous.source : { kind: 'placeholder' as const, note: BED_NOTE };
  return { ...placeholderBed({ travel }), ...(previous ?? {}), width: d.width, depth: d.depth, thickness: d.thickness, revision: (previous?.revision ?? 0) + 1, source, savedAt: at };
}

/** The record for a draft: a new one, or `base` revised; `boardId` binds it to the connected board (R4). */
export function machineFromDraft(d: MachineDraft, previous: MachineProfile | null, boardId: string | null, at: string): MachineProfile {
  const t = templateOf(d.templateId);
  const base = previous === null ? null : profileForTemplate(previous, t);
  const travel = base?.travel ?? t.travel;
  const bed = bedFor(d, base?.bed, travel, at);
  const head: MachineProfile = base ?? { id: `m-${t.id}-${Date.parse(at).toString(36)}`, name: d.name, templateId: t.id, drive: t.drive, travel, spindle: 'Trim router', createdAt: at, revision: 0, homeFrame: 'front-left-top' };
  const { boardId: oldBoard, ...rest } = head;
  const bound = boardId ?? oldBoard;
  return { ...rest, name: d.name.trim(), templateId: d.templateId, bed, revision: (head.revision ?? 1) + 1, ...(bound === undefined ? {} : { boardId: bound }) };
}

export function boardOwner(boardId: string | null, machines: readonly MachineProfile[]): MachineProfile | null {
  return boardId === null ? null : machines.find((m) => m.boardId === boardId) ?? null;
}

/** Creates the machine, or updates the one `setupMachineId` names (Review Focus 2); selects it; returns its id. */
export function saveDraft(d: MachineDraft, setupMachineId: string | null, boardId: string | null, at = new Date().toISOString()): string {
  const list = machineStore.current();
  const owner = boardOwner(boardId, list);
  if (owner !== null && owner.id !== setupMachineId) {
    // Next must never copy a different profile's draft over the connected machine.
    selectedMachineStore.set(owner.id);
    return owner.id;
  }
  const base = list.find((m) => m.id === setupMachineId) ?? null;
  const next = machineFromDraft(d, base, boardId, at);
  machineStore.set(base === null ? [...list, next] : list.map((m) => (m.id === base.id ? next : m)));
  selectedMachineStore.set(next.id);
  return next.id;
}
