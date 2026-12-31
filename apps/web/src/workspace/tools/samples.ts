/**
 * Which stored tools are the demo's own, untouched (owner, 2026-12-31: "The samples leave My tools. Only the person's
 * own bits stay."). Older versions of Run kept them in the library and in the account; a tool the person changed or
 * renumbered is theirs and stays. Pure.
 */
import { canonical } from '../canonical.ts';
import { DEMO_TOOL, SEED_TOOLS, type SeedTool } from '../librarySeed.ts';
import { cleanSeedTool } from './cleanSeedTool.ts';

const samples = new Map(SEED_TOOLS.map((e) => [e.tool.id, e]));
/** The demo's end mill, or the copy an older Run added beside one the person had changed ("demo.quarter-2f.2"). */
const isDemoId = (id: string): boolean => id.replace(/\.\d+$/, '') === DEMO_TOOL.id;

export function isSample({ number, tool }: Pick<SeedTool, 'number' | 'tool'>): boolean {
  const sample = samples.get(tool.id);
  const original = sample?.tool ?? (isDemoId(tool.id) ? DEMO_TOOL : null);
  if (original === null) return false;
  const { firmwareSlot, ...rest } = cleanSeedTool(tool);
  if ((firmwareSlot?.lengthOffset ?? 0) !== 0) return false;
  // The demo's end mill took any free number. A sample has its own.
  if (sample !== undefined && (firmwareSlot?.t ?? number) !== sample.number) return false;
  return canonical({ ...rest, id: original.id }) === canonical(original);
}

export function withoutSamples<T extends Pick<SeedTool, 'number' | 'tool'>>(list: readonly T[]): readonly T[] {
  return list.some(isSample) ? list.filter((e) => !isSample(e)) : list;
}
