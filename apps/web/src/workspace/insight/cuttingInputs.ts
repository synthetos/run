import { toolMaterialLabel } from '../tools/labels.ts';
import { toolDisplayName } from '../tools/displayName.ts';
import type { Material, Tool } from '@synthetos/library';
import { referenceFor } from './chipLoad.ts';

export const MM_PER_IN = 25.4;

export interface CuttingInput {
  /** `tool` as the board reports it; null when not reported. */
  readonly toolNumber: number | null;
  /**
   * The board's status list carries `tool` (run adds it, OD-34), so `toolNumber` follows M6 live. When it does not,
   * the value is the one read at connect and can be stale.
   */
  readonly toolLive: boolean;
  /** While a job runs: the T number in effect at the executing line, from the file (the 3D marker's tool). */
  readonly fileTool: number | null;
  readonly tools: readonly { readonly number: number | null; readonly tool: Tool }[];
  /** The job's stock material: its id, and the record when the library has it. Null id: no job or no material. */
  readonly materialId: string | null;
  readonly material: Material | null;
  /** `vel` and `feed` as reported, in the board's units per minute; `sps` (the commanded speed after the clamp). */
  readonly vel: number | null;
  readonly feed: number | null;
  readonly sps: number | null;
  /** `spe` (or `spc`) as reported: false while the spindle is off, null when not reported. */
  readonly spindleOn: boolean | null;
  /** The speed the job's file commands, when it commands one (the check's single speed); used when sps is not reported. */
  readonly fileSpeed: number | null;
  readonly inches: boolean;
}

/** A missing piece: one line, and what fixes it. */
export type Fix = { readonly kind: 'tool'; readonly number: number; readonly label: string } | { readonly kind: 'step'; readonly step: 'stock'; readonly label: string } | { readonly kind: 'view'; readonly view: 'materials'; readonly label: string };
export interface Missing {
  readonly text: string;
  readonly fix: Fix | null;
}

const finite = (v: number | null): v is number => v !== null && Number.isFinite(v);

export function feedInput(i: CuttingInput) {
  const scale = i.inches ? MM_PER_IN : 1;
  // Feed: the live path velocity while moving, otherwise the programmed F the board reports.
  if (finite(i.vel) && i.vel > 0) return { mmMin: i.vel * scale, from: 'moving' as const };
  return finite(i.feed) ? { mmMin: i.feed * scale, from: 'programmed' as const } : null;
}

export function spindleInput(i: CuttingInput) {
  if (i.spindleOn === false) return { rpm: 0, from: 'board' as const };
  if (finite(i.sps)) return { rpm: i.sps, from: 'board' as const };
  return finite(i.fileSpeed) ? { rpm: i.fileSpeed, from: 'file' as const } : null;
}

function toolNumber(i: CuttingInput) {
  // The board's live tool wins; the file's only stands in, during a job, when the board does not report it.
  const fromFile = !(i.toolLive && i.toolNumber !== null) && i.fileTool !== null && i.fileTool > 0;
  const n = fromFile ? i.fileTool : i.toolNumber;
  return { n, fromFile };
}

export function activeTool(i: CuttingInput, missing: Missing[]) {
  const { n, fromFile } = toolNumber(i);
  const entry = n === null || n <= 0 ? undefined : i.tools.find((t) => t.number === n);
  if (n === null) missing.push({ text: 'The board has not reported a tool.', fix: null });
  else if (n <= 0) missing.push({ text: 'No tool chosen (T0).', fix: null });
  else if (entry === undefined) missing.push({ text: `Tool T${n} isn’t in your tool table.`, fix: { kind: 'tool', number: n, label: `Add T${n}` } });
  const t = entry?.tool ?? null;
  const tool = t === null || n === null ? null : { number: n, name: toolDisplayName(t), diameter: t.geometry.diameter, flutes: t.geometry.flutes, from: fromFile ? ('file' as const) : ('board' as const) };
  if (t !== null && n !== null && !(t.geometry.flutes > 0)) missing.push({ text: `T${n} has no flute count.`, fix: { kind: 'tool', number: n, label: `Edit T${n}` } });
  return { record: t, tool };
}

export function cuttingReference(i: CuttingInput, t: Tool | null, missing: Missing[]) {
  if (i.materialId === null) missing.push({ text: 'No material set for this job.', fix: { kind: 'step', step: 'stock', label: 'Stock & workholding' } });
  const reference = t === null || i.materialId === null ? null : referenceFor(t, i.materialId, i.material);
  if (t !== null && i.materialId !== null && reference === null) {
    missing.push({ text: `No chip-load data for ${toolMaterialLabel(t.toolMaterial)} in ${i.material?.name ?? 'this material'}.`, fix: { kind: 'view', view: 'materials', label: 'Materials' } });
  }
  return reference;
}
