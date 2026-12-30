/**
 * Place job's margins (owner, 2026-11-09): how far the job's cut stays from each edge of the stock at the planned
 * zero, from the toolpath's cutting moves (feeds and arcs), widened by the tool's radius when it is known. A
 * negative margin is a cut past that edge. Pure. It reads the plan, not the machine: it says nothing about where
 * the board's work zero is.
 */
import type { SegmentList } from '@synthetos/gcode-view';
import { scanCutBounds, visitCutVertices, type CutBounds } from '../gcode-worker/cutBounds.ts';
import { plannedZero, stockFootprint, type Job } from './jobModel.ts';

export type { CutBounds };
type Path = Pick<SegmentList, 'vertices' | 'kinds'>;
type Extents = Pick<CutBounds, 'minX' | 'minY' | 'maxX' | 'maxY'> & { readonly path?: Path; readonly radial?: (x: number, y: number) => number };

export interface Margins {
  readonly rim?: number;
  readonly left: number;
  readonly front: number;
  readonly right: number;
  readonly back: number;
  /** The tool radius included, mm, or null when the tool's size is not known (margins to the tool's centre). */
  readonly radius: number | null;
}

/** The worker already scanned the segment list. Plain lists can still be measured directly. */
export function cutBounds(list: Path & { readonly cut?: CutBounds | null }, includePath = false): (CutBounds & Extents) | null {
  const cut = list.cut === undefined ? scanCutBounds(list) : list.cut;
  return includePath && cut !== null ? { ...cut, path: list } : cut;
}

// Reuse the distances for the current datum and the alternative corners across live board updates.
const distances = new WeakMap<Path, Map<string, number>>();

function farthest(cut: Extents, x: number, y: number): number {
  if (cut.radial) return cut.radial(x, y);
  const path = cut.path;
  if (path === undefined) return Math.hypot(Math.max(Math.abs(cut.minX - x), Math.abs(cut.maxX - x)),
    Math.max(Math.abs(cut.minY - y), Math.abs(cut.maxY - y)));
  const cache = distances.get(path) ?? new Map<string, number>();
  const key = `${x},${y}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  let squared = 0;
  visitCutVertices(path, i => {
    const dx = path.vertices[i * 3]! - x;
    const dy = path.vertices[i * 3 + 1]! - y;
    squared = Math.max(squared, dx * dx + dy * dy);
  });
  if (cache.size >= 6) cache.clear();
  const distance = Math.sqrt(squared);
  cache.set(key, distance);
  distances.set(path, cache);
  return distance;
}

/**
 * The margins with the job's zero at `zero` (machine mm; default its planned zero), with `radius` (mm) added to the
 * cut, or null for an unknown tool.
 */
export function placeMargins(job: Job, cut: Extents, radius: number | null, zero: { readonly x: number; readonly y: number } = plannedZero(job)): Margins {
  const z = zero;
  const t = job.setup.bed.toMachine;
  const f = stockFootprint(job.setup.stock);
  const r = radius ?? 0;
  const sx0 = f.x0 + t.x;
  const sy0 = f.y0 + t.y;
  if (job.setup.stock.shape === 'round') {
    const half = f.w / 2;
    const rim = half - farthest(cut, sx0 + half - z.x, sy0 + half - z.y) - r;
    return { rim, left: rim, right: rim, front: rim, back: rim, radius };
  }
  return {
    left: cut.minX + z.x - r - sx0,
    front: cut.minY + z.y - r - sy0,
    right: sx0 + f.w - (cut.maxX + z.x + r),
    back: sy0 + f.d - (cut.maxY + z.y + r),
    radius,
  };
}

const mm = (n: number): string => `${Number(n.toFixed(1)).toString().replace('-', '−')} mm`;

/** "Left 5 mm · Front 5 mm · Right 37 mm · Back 12 mm". */
export function marginsText(m: Margins): string {
  if (m.rim !== undefined) return `Edge ${mm(m.rim)}`;
  return `Left ${mm(m.left)} · Front ${mm(m.front)} · Right ${mm(m.right)} · Back ${mm(m.back)}`;
}

/** The edges the cut goes past, in words ("The cut goes 2 mm past the left edge."), or null when it stays on the stock. */
export function pastEdgesText(m: Margins): string | null {
  if (m.rim !== undefined) return m.rim < -0.05 ? `The cut goes ${mm(-m.rim)} past the edge.` : null;
  const past = (['left', 'front', 'right', 'back'] as const).filter((e) => m[e] < -0.05);
  if (past.length === 0) return null;
  if (past.length === 4) return 'The cut goes past all four edges.';
  const [first, second] = past;
  if (first && second && past.length === 2 && mm(-m[first]) === mm(-m[second])) {
    return 'The cut goes ' + mm(-m[first]) + ' past the ' + first + ' and ' + second + ' edges.';
  }
  return past.map((e) => `The cut goes ${mm(-m[e])} past the ${e} edge.`).join(' ');
}

/** What the margins include, in words. */
export function radiusText(radius: number | null): string {
  return radius === null ? 'Tool size not known: margins are to the tool’s centre.' : `Includes the tool’s ${mm(radius)} radius.`;
}
