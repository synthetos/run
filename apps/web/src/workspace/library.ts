import { computed } from '@preact/signals';
import type { MachineBed, MachineProfile } from '@synthetos/library';
import { machineStore, selectedMachineStore } from './libraryStores.ts';

/**
 * The library adapter: tools, materials, machine profiles and the setup,
 * on `@synthetos/library` records (MACHINING_ASSISTANT §2, §3, §8). Views
 * import from here, never from storage or the seed directly.
 *
 * - Materials are the package's built-ins (every number a flagged
 *   placeholder) plus my own forks, kept as `LibraryFork` edits and resolved
 *   over their parent version.
 * - Tools are `Tool` records; every edit goes through `reviseRecord`, so a
 *   change the schema refuses is never stored.
 * - Purchase and datasheet links render only through `safeExternalLink`.
 * - Stock and fixture are the package's `Stock` and `Fixture`.
 *
 * Records persist through workspace/storage.ts (localStorage today, account
 * sync later).
 */
// The machine profile and bed types are the package's (`@synthetos/library` machine.ts), shared with the account store.
export {
  safeExternalLink,
  type AxisProfile, type BedSource, type HomeFrame, type MachineBed, type MachineProfile,
  type Fixture, type Material, type PurchaseLink, type Stock, type Tool,
} from '@synthetos/library';
export * from './libraryStores.ts';
export * from './materials.ts';
export * from './libraryTools.ts';

/** The selected machine profile, or null. */
export const selectedMachine = computed<MachineProfile | null>(() => {
  const id = selectedMachineStore.value.value;
  return machineStore.value.value.find((m) => m.id === id) ?? null;
});

/** What the selected machine says is wired to the coolant output, or null (no machine, or no choice yet). */
export const selectedCoolant = computed<NonNullable<MachineProfile['coolant']> | null>(() => selectedMachine.value?.coolant ?? null);

/** A profile's revision (records from before revisions read as 1). */
export function machineRevision(m: MachineProfile): number {
  return m.revision ?? 1;
}

/** The default spoilboard thickness assumed until measured, mm. */
export const PLACEHOLDER_BED_THICKNESS = 19;

/**
 * The bed a profile implies until one is recorded: the travel's footprint, a 19 mm board, its top at the
 * bottom of Z travel below home (home at the front-left, Z at the top). Every number is a placeholder.
 */
export function placeholderBed(m: Pick<MachineProfile, 'travel'>): MachineBed {
  return {
    revision: 0,
    width: m.travel.x,
    depth: m.travel.y,
    thickness: PLACEHOLDER_BED_THICKNESS,
    outline: null,
    holes: [],
    toMachine: { x: 0, y: 0, z: -m.travel.z },
    source: { kind: 'placeholder', note: 'From the profile’s travel: measure the bed and where its top sits below home.' },
    savedAt: '',
  };
}

/** The machine's bed: its recorded revision, or the placeholder. */
export function bedOf(m: MachineProfile): MachineBed {
  return m.bed ?? placeholderBed(m);
}

/** True when the bed's dimensions are not from a measurement or drawing (shown as Placeholder, excluded from fit certainty). */
export function bedIsPlaceholder(bed: MachineBed): boolean {
  return bed.source.kind === 'placeholder';
}

/** Changes a profile: a new revision of it. Returns false when there is no such machine. */
export function updateMachine(id: string, patch: Partial<Omit<MachineProfile, 'id' | 'revision'>>): boolean {
  const list = machineStore.value.value;
  const m = list.find((x) => x.id === id);
  if (m === undefined) return false;
  machineStore.set(list.map((x) => (x.id === id ? { ...x, ...patch, revision: machineRevision(x) + 1 } : x)));
  return true;
}

/** Saves a bed as the machine's next bed revision (a new machine revision too). Returns the saved bed, or null. */
export function saveMachineBed(id: string, bed: Omit<MachineBed, 'revision' | 'savedAt'>, now: () => Date = () => new Date()): MachineBed | null {
  const m = machineStore.value.value.find((x) => x.id === id);
  if (m === undefined) return null;
  const next: MachineBed = { ...bed, revision: (m.bed?.revision ?? 0) + 1, savedAt: now().toISOString() };
  updateMachine(id, { bed: next });
  return next;
}
