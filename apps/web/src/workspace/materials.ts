import { computed } from '@preact/signals';
import {
  BUILTIN_MATERIALS, builtinMaterial, editFork, forkRecord, readMaterial, resolveFork, reviseRecord,
  type LibraryFork, type Material, type MaterialFamily,
} from '@synthetos/library';
import { myMaterialStore, ownMaterialStore } from './libraryStores.ts';

export const FAMILIES: Readonly<Record<MaterialFamily, string>> = {
  aluminium: 'Aluminium',
  'brass-copper': 'Brass and copper',
  steel: 'Steel',
  plastic: 'Plastics',
  wood: 'Wood',
  composite: 'Composites',
  foam: 'Foam',
  pcb: 'PCB',
};

/** A swatch colour per family, for the material list and the setup drawing (illustration only). */
export const FAMILY_COLOR: Readonly<Record<MaterialFamily, readonly [number, number, number]>> = {
  aluminium: [196, 205, 212],
  'brass-copper': [205, 172, 92],
  steel: [150, 158, 166],
  plastic: [200, 220, 230],
  wood: [214, 184, 140],
  composite: [150, 160, 110],
  foam: [214, 196, 160],
  pcb: [196, 140, 82],
};

export const NOT_OFFERED = 'Magnesium is not offered: its fine chips catch fire and burn too hot for water to put out.';

/** True when a material carries a do-not-machine note: no cutting data, and the advisor refuses it. */
export function doNotMachine(m: Material): boolean {
  return m.safety.some((s) => s.severity === 'do-not-machine');
}

export interface MaterialView {
  readonly material: Material;
  readonly source: 'builtin' | 'mine';
  /** For one of mine: the fork record. */
  readonly fork?: LibraryFork;
}

function resolved(fork: LibraryFork): MaterialView | null {
  const parent = builtinMaterial(fork.forkOf.id);
  if (parent === undefined || fork.kind !== 'material') return null;
  const r = resolveFork(fork as LibraryFork & { readonly kind: 'material' }, parent);
  return r.ok ? { material: r.value, source: 'mine', fork } : null;
}

export const allMaterials = computed<readonly MaterialView[]>(() => [
  ...BUILTIN_MATERIALS.map((material) => ({ material, source: 'builtin' as const })),
  ...myMaterialStore.value.value.map(resolved).filter((m): m is MaterialView => m !== null),
  ...ownMaterialStore.value.value.map((material) => ({ material, source: 'mine' as const })),
]);

/** Keep labels consistent even when the stock picker excludes a restricted material. */
export const materialLabels = computed(() => {
  const counts = new Map<string, number>();
  for (const { material: m } of allMaterials.value) counts.set(m.name, (counts.get(m.name) ?? 0) + 1);
  const labels = new Map<string, string>();
  const used = new Map<string, number>();
  for (const { material: m } of allMaterials.value) {
    const label = counts.get(m.name) === 1 || !m.grade ? m.name : m.name + ' · ' + m.grade;
    const index = (used.get(label) ?? 0) + 1;
    used.set(label, index);
    labels.set(m.id, index === 1 ? label : label + ' (' + index + ')');
  }
  return labels;
});

/** How many materials are mine (copies and my own). */
export const myMaterialCount = computed(() => allMaterials.value.filter((m) => m.source === 'mine').length);

export function materialView(id: string): MaterialView | null {
  return allMaterials.value.find((m) => m.material.id === id) ?? null;
}

export function material(id: string): Material | null {
  return materialView(id)?.material ?? null;
}

export function materialColor(id: string): readonly number[] {
  const m = material(id);
  return m === null ? FAMILY_COLOR.aluminium : FAMILY_COLOR[m.family];
}

/** Makes my own copy of a built-in material: a fork that inherits every value until one is changed. */
export function forkMaterial(id: string): string | null {
  const base = builtinMaterial(id);
  if (base === undefined || doNotMachine(base)) return null;
  const list = myMaterialStore.current();
  const forkId = `mine.${base.id.replace(/^builtin\./, '')}-${Date.now().toString(36)}`.slice(0, 64);
  const fork = forkRecord('material', base, forkId);
  if (!fork.ok) return null;
  const named = editFork(fork.value as LibraryFork & { readonly kind: 'material' }, base, 'name', `My ${base.name}`);
  myMaterialStore.set([...list, named.ok ? named.value : fork.value]);
  return forkId;
}

/** Edits one field of one of my materials. Returns why the edit was refused, or null. */
export function editMyMaterial(id: string, path: 'name' | 'notes' | 'purchase', value: unknown): string | null {
  const list = myMaterialStore.current();
  const fork = list.find((f) => f.id === id);
  const parent = fork === undefined ? undefined : builtinMaterial(fork.forkOf.id);
  if (fork === undefined || parent === undefined) return 'This material is not one of yours.';
  const next = editFork(fork as LibraryFork & { readonly kind: 'material' }, parent, path, value);
  if (!next.ok) return next.issues[0]?.message ?? 'The change was refused.';
  myMaterialStore.set(list.map((f) => (f.id === id ? next.value : f)));
  return null;
}

/** The fields of a material the create/edit form writes (everything but id, version and forkOf). */
export type MaterialFields = Omit<Material, 'id' | 'version' | 'forkOf'>;

const EDIT_FIELDS: readonly (keyof MaterialFields)[] = ['name', 'family', 'grade', 'physical', 'cutting', 'coolant', 'behaviour', 'safety', 'stockForms', 'purchase', 'description', 'notes'];

function firstIssue(r: { readonly ok: false; readonly issues: readonly { readonly path: string; readonly message: string }[] }): string {
  const i = r.issues[0];
  return i === undefined ? 'The material was refused.' : `${i.path === '' ? '' : `${i.path}: `}${i.message}`;
}

/** Creates one of my own materials. Returns its id, or why the schema refused it. */
export function createMaterial(fields: MaterialFields): { readonly id: string } | { readonly error: string } {
  const slug = fields.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'material';
  const id = `mine.${slug}-${Date.now().toString(36)}`.slice(0, 64);
  const r = readMaterial({ ...JSON.parse(JSON.stringify(fields)), id, version: 1 });
  if (!r.ok) return { error: firstIssue(r) };
  ownMaterialStore.set([...ownMaterialStore.current(), r.value]);
  return { id };
}

/** Saves an edit of one of my materials (a copy or my own); built-ins are never edited. Returns why it was refused, or null. */
export function updateMaterial(id: string, fields: MaterialFields): string | null {
  const records = ownMaterialStore.current();
  const own = records.find((m) => m.id === id);
  if (own !== undefined) {
    const r = reviseRecord('material', own, JSON.parse(JSON.stringify(fields)) as Record<string, unknown>);
    if (!r.ok) return firstIssue(r);
    ownMaterialStore.set(records.map((m) => (m.id === id ? r.value : m)));
    return null;
  }
  const list = myMaterialStore.current();
  const fork = list.find((f) => f.id === id);
  const parent = fork === undefined ? undefined : builtinMaterial(fork.forkOf.id);
  const current = material(id);
  if (fork === undefined || parent === undefined || current === null) return 'Only your own materials can be edited. Make your own copy first.';
  let next = fork as LibraryFork & { readonly kind: 'material' };
  for (const field of EDIT_FIELDS) {
    if (JSON.stringify(current[field]) === JSON.stringify(fields[field])) continue;
    const r = editFork(next, parent, field, JSON.parse(JSON.stringify(fields[field])));
    if (!r.ok) return firstIssue(r);
    next = r.value as LibraryFork & { readonly kind: 'material' };
  }
  myMaterialStore.set(list.map((f) => (f.id === id ? next : f)));
  return null;
}

/** Deletes one of my materials. Built-ins cannot be deleted. Returns false when it is not mine. */
export function deleteMaterial(id: string): boolean {
  const records = ownMaterialStore.current();
  if (records.some((m) => m.id === id)) {
    ownMaterialStore.set(records.filter((m) => m.id !== id));
    return true;
  }
  const forks = myMaterialStore.current();
  if (forks.some((f) => f.id === id)) {
    myMaterialStore.set(forks.filter((f) => f.id !== id));
    return true;
  }
  return false;
}
