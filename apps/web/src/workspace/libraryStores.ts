import {
  BUILTIN_MATERIALS, readFork, readMaterial, readStock, readTool,
  type Fixture, type LibraryFork, type MachineProfile, type Material, type Stock,
} from '@synthetos/library';
import type { SeedTool } from './librarySeed.ts';
import { afterLoad, isArray, isObject, stored } from './storage.ts';
import { cleanSeedTool } from './tools/cleanSeedTool.ts';
import { withoutSamples } from './tools/samples.ts';

/** The setup as the Setup view kept it before jobs (storage `setup.v2`); read once, to migrate it into the draft job. */
export interface SetupState {
  readonly bed: { readonly width: number; readonly depth: number; readonly thickness: number };
  readonly stock: Stock;
  readonly fixture: Fixture | null;
  readonly clamps: boolean;
}

export type ToolEntry = SeedTool;

// ---------------------------------------------------------------- stores

const isToolList = (v: unknown): v is ToolEntry[] => isArray(v) && v.every((t) => isObject(t) && typeof t['number'] === 'number' && readTool(t['tool']).ok);
const isForks = (v: unknown): v is LibraryFork[] => isArray(v) && v.every((f) => readFork(f).ok);
const isMachines = (v: unknown): v is MachineProfile[] => isArray(v) && v.every((m) => isObject(m) && typeof m['id'] === 'string' && typeof m['name'] === 'string' && isObject(m['travel']));
const isSelected = (v: unknown): v is string | null => v === null || typeof v === 'string';
/**
 * The old setup record, read leniently: the fixture's source hash never matched the library schema (the
 * sample's was "sample", a picked file's FNV-1a), so a strict read lost every stored fixture. The job
 * migration (jobModel.ts) repairs the hash; here the fixture only has to look like one.
 */
const looksLikeFixture = (v: unknown): v is Fixture => isObject(v) && typeof v['name'] === 'string' && isArray(v['outline']) && isArray(v['holes']) && typeof v['height'] === 'number' && isObject(v['position']) && isObject(v['source']);
const isSetup = (v: unknown): v is SetupState =>
  isObject(v) && isObject(v['bed']) && readStock(v['stock']).ok && (v['fixture'] === null || looksLikeFixture(v['fixture'])) && typeof v['clamps'] === 'boolean';

/** My tools: only the person's own. The demo project brings its own list (demoTools.ts). */
export const toolStore = stored<readonly ToolEntry[]>('tools.v2', [], isToolList);
// Persist only changed copies. Retrying after blocked storage is safe; subsequent loads are no-ops.
afterLoad(() => {
  const before = toolStore.value.peek();
  const own = withoutSamples(before);
  const next = own.map(entry => { const tool = cleanSeedTool(entry.tool); return tool === entry.tool ? entry : { ...entry, tool }; });
  if (own !== before || next.some((entry, i) => entry !== own[i])) toolStore.set(next);
});
export const myMaterialStore = stored<readonly LibraryFork[]>('materials.v2', [], isForks);
const isOwnMaterials = (v: unknown): v is Material[] => isArray(v) && v.every((m) => readMaterial(m).ok);
/** Materials I created from scratch (full records, versioned with `reviseRecord`). */
export const ownMaterialStore = stored<readonly Material[]>('materials.own.v1', [], isOwnMaterials);
export const machineStore = stored<readonly MachineProfile[]>('machines', [], isMachines);
export const selectedMachineStore = stored<string | null>('machine-selected', null, isSelected);

/** The sample fixture plate: a rounded 300 × 200 mm plate with a grid of holes (the study's sample). */
export function sampleFixture(width = 300, depth = 200): Fixture {
  const r = 12;
  const outline: [number, number][] = [];
  const corner = (cx: number, cy: number, a0: number): void => {
    for (let k = 0; k <= 6; k++) {
      const a = a0 + (k / 6) * (Math.PI / 2);
      outline.push([Math.round((cx + r * Math.cos(a)) * 1000) / 1000, Math.round((cy + r * Math.sin(a)) * 1000) / 1000]);
    }
  };
  corner(width - r, r, -Math.PI / 2);
  corner(width - r, depth - r, 0);
  corner(r, depth - r, Math.PI / 2);
  corner(r, r, Math.PI);
  const holes: [number, number, number][] = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) holes.push([25 + i * 50, 25 + j * 50, 3.25]);
  return { id: 'sample.fixture-plate', name: 'Fixture plate (sample)', source: { file: 'sample-fixture-plate.svg', kind: 'svg', hash: SAMPLE_HASH }, outline, holes, height: 12, position: { x: 160, y: 120 }, material: 'Aluminium' };
}

/** The fixture schema wants a SHA-256; a built-in or unverified source carries this all-zero one and says so. */
export const SAMPLE_HASH = '0'.repeat(64);

/** A new job's stock is MDF (first-time walk C14): what a hobby router cuts first, not aluminium. */
const MDF = (BUILTIN_MATERIALS.find((m) => m.id === 'builtin.mdf') ?? BUILTIN_MATERIALS[0]) as Material;

export const SEED_SETUP: SetupState = {
  bed: { width: 790, depth: 790, thickness: 19 },
  stock: { shape: 'block', width: 200, depth: 140, thickness: 6.35, materialRef: { id: MDF.id, version: MDF.version }, position: { x: 160, y: 120 }, zero: { corner: 'front-left', height: 'top' } },
  fixture: sampleFixture(),
  clamps: false,
};
/**
 * The pre-job setup record (`setup.v2`). Kept for the migration into the draft job only (jobModel.ts): it is
 * never written again and never deleted, so the original stays until the draft has been persisted.
 */
export const legacySetupStore = stored<SetupState>('setup.v2', SEED_SETUP, isSetup);
