import { freeToolNumber } from './tools/freeNumber.ts';
import { reviseRecord, type Tool } from '@synthetos/library';
import { toolStore, type ToolEntry } from './libraryStores.ts';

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
