/**
 * Place job's margins (owner, 2026-11-09): how far the job's cut stays from each edge of the stock at the planned
 * zero, from the toolpath's cutting moves (feeds and arcs), widened by the tool's radius when it is known. A
 * negative margin is a cut past that edge. Pure. It reads the plan, not the machine: it says nothing about where
 * the board's work zero is.
 */
import type { SegmentList } from '@synthetos/gcode-view';
import { scanCutBounds, type CutBounds } from '../gcode-worker/cutBounds.ts';
import { plannedZero, stockFootprint, type Job } from './jobModel.ts';

export type { CutBounds };

export interface Margins {
  readonly left: number;
  readonly front: number;
  readonly right: number;
  readonly back: number;
  /** The tool radius included, mm, or null when the tool's size is not known (margins to the tool's centre). */
  readonly radius: number | null;
}

/** The worker already scanned the segment list. Plain lists can still be measured directly. */
export function cutBounds(list: Pick<SegmentList, 'vertices' | 'kinds'> & { readonly cut?: CutBounds | null }): CutBounds | null {
  return list.cut === undefined ? scanCutBounds(list) : list.cut;
}

/**
 * The margins with the job's zero at `zero` (machine mm; default its planned zero), with `radius` (mm) added to the
 * cut, or null for an unknown tool.
 */
export function placeMargins(job: Job, cut: Pick<CutBounds, 'minX' | 'minY' | 'maxX' | 'maxY'>, radius: number | null, zero: { readonly x: number; readonly y: number } = plannedZero(job)): Margins {
  const z = zero;
  const t = job.setup.bed.toMachine;
  const f = stockFootprint(job.setup.stock);
  const r = radius ?? 0;
  const sx0 = f.x0 + t.x;
  const sy0 = f.y0 + t.y;
  return {
    left: cut.minX + z.x - r - sx0,
    front: cut.minY + z.y - r - sy0,
    right: sx0 + f.w - (cut.maxX + z.x + r),
    back: sy0 + f.d - (cut.maxY + z.y + r),
    radius,
  };
}

const mm = (n: number): string => `${n < 0 ? '−' : ''}${String(Math.abs(Number(n.toFixed(1))))} mm`;

/** "Left 5 mm · Front 5 mm · Right 37 mm · Back 12 mm". */
export function marginsText(m: Margins): string {
  return `Left ${mm(m.left)} · Front ${mm(m.front)} · Right ${mm(m.right)} · Back ${mm(m.back)}`;
}

/** The edges the cut goes past, in words ("The cut goes 2 mm past the left edge."), or null when it stays on the stock. */
export function pastEdgesText(m: Margins): string | null {
  const past = (['left', 'front', 'right', 'back'] as const).filter((e) => m[e] < -0.05);
  if (past.length === 0) return null;
  return past.map((e) => `The cut goes ${mm(-m[e])} past the ${e} edge.`).join(' ');
}

/** What the margins include, in words. */
export function radiusText(radius: number | null): string {
  return radius === null ? 'Tool size not known: margins are to the tool’s centre.' : `Includes the tool’s ${mm(radius)} radius.`;
}
