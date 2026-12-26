import { computed } from '@preact/signals';
import { freeToolNumber } from './tools/freeNumber.ts';
import { reviseRecord, type Tool } from '@synthetos/library';
import { toolStore, type ToolEntry } from './libraryStores.ts';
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

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export const TOOL_KINDS: Readonly<Record<string, string>> = {
  flat: 'End mill',
  ball: 'Ball nose',
  'bull-nose': 'Bull nose',
  'v-bit': 'V-bit',
  chamfer: 'Chamfer',
  drill: 'Drill',
  engraver: 'Engraver',
  'o-flute': 'O-flute',
  surfacing: 'Surfacing',
  'thread-mill': 'Thread mill',
};

export const SOURCE_LABELS: Readonly<Record<string, string>> = { manufacturer: 'Manufacturer', synthetos: 'Synthetos', user: 'Mine', ai: 'AI' };

// ---------------------------------------------------------------- tools

/** Revises a tool (a new version, checked by the schema). Returns why it was refused, or null. */
export function updateTool(id: string, patch: Readonly<Record<string, unknown>>): string | null {
  const list = toolStore.value.value;
  const entry = list.find((t) => t.tool.id === id);
  if (entry === undefined) return 'No such tool.';
  const next = reviseRecord('tool', entry.tool, patch);
  if (!next.ok) return next.issues[0]?.message ?? 'The change was refused.';
  toolStore.set(list.map((t) => (t.tool.id === id ? { ...t, tool: next.value } : t)));
  return null;
}

/** Deletes a tool from the library (C1). Returns false when there is no such tool. */
export function deleteTool(id: string): boolean {
  const list = toolStore.value.value;
  if (!list.some((t) => t.tool.id === id)) return false;
  toolStore.set(list.filter((t) => t.tool.id !== id));
  return true;
}

/** The tools in T-number order (C16): the list, the pickers and the key read them this way. */
export function toolsByNumber(list: readonly ToolEntry[]): readonly ToolEntry[] {
  return [...list].sort((a, b) => a.number - b.number);
}

/** Builds an unsaved tool with an empty display name. */
export function newTool(number: number): Tool {
  return {
    id: `mine.t${number}-${Date.now().toString(36)}`,
    version: 1,
    name: '',
    type: 'flat',
    geometry: { diameter: 3.175, shank: 3.175, flutes: 2, fluteLength: 12, overallLength: 38 },
    toolMaterial: 'carbide',
    coating: 'uncoated',
    description: '',
    notes: '',
    purchase: [],
    cuttingData: [],
    life: { minutes: 0, byMaterial: [] },
    tags: [],
    images: [],
  };
}

/** Adds a tool at the first free number unless an explicit number was requested. */
export function addTool(number = freeToolNumber(toolStore.value.value)): string {
  const tool = newTool(number);
  toolStore.set([...toolStore.value.value, { number, store: null, tool }]);
  return tool.id;
}

export function money(n: number | undefined, currency = 'USD'): string {
  return n === undefined ? '—' : `${currency === 'USD' ? '$' : `${currency} `}${n.toFixed(2)}`;
}

// ---------------------------------------------------------------- machines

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
