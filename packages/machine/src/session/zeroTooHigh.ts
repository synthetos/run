/**
 * Whether a lower Z work zero alone would cure a blocked travel check: Zero was pressed with the tool still above the
 * stock, so the whole file sits too high (walk of 2026-12-31). It only marks the finding for the page's advice; what
 * blocks and what does not is decided in travelCheck.ts and is the same with or without the mark.
 *
 * Said only when it is certain. Every move past travel is past the top of Z, the file still fits below once it is
 * lowered by that much, and every Z in it moves with the active work zero. Anything else gives no mark. Pure.
 */
import type { SanitizeResult, SentLine } from '@synthetos/safety';
import { WORD } from './fileModes.ts';
import { liveStart } from './job/model.ts';
import { pastLimit, travelLimits } from './travelCheck.ts';
import type { TravelCheck } from './travelTypes.ts';
import type { SessionState } from './types.ts';

type Limits = ReturnType<typeof travelLimits>;
type Extent = SanitizeResult['extents'][number]['extent'];

const AXES = ['X', 'Y', 'Z', 'A', 'B', 'C'] as const;
/** Codes that leave the active work zero, or move it: machine coordinates, stored positions, offsets, probing. */
const OWN_ZERO = /^G(?:10|28|30|38|43|49|53|92)(?:\.|$)/;

/** Every Z of the file is an absolute one from the work zero in force now. */
function* followsZero(lines: readonly SentLine[], start: ReturnType<typeof liveStart>): Generator<void, boolean> {
  let absolute = start.distance === 'G90';
  let scanned = 0;
  for (const { body } of lines) {
    if (++scanned % 64 === 0) yield;
    const words = [...body.matchAll(WORD)].map(([, letter, value]) => `${(letter as string).toUpperCase()}${Number(value)}`);
    if (words.some((w) => OWN_ZERO.test(w) || (/^G5[4-9]$/.test(w) && w !== start.wcs))) return false;
    if (words.includes('G90')) absolute = true;
    if (words.includes('G91')) absolute = false;
    if (!absolute && words.some((w) => w.startsWith('Z'))) return false;
  }
  return true;
}

/** How far past the top of Z this line goes (0 when it fits) and its lowest Z, or null when another limit is in the way or unknown. */
function pastTop(extent: Extent, limits: Limits): { over: number; bottom: number } | null {
  let over = 0;
  let bottom = Infinity;
  for (const axis of AXES) {
    const limit = limits[axis];
    if (limit.kind === 'none') continue;
    const reach = extent[axis];
    if (limit.kind === 'unread' || reach === null) return null;
    if (axis === 'Z') bottom = reach.min;
    const past = pastLimit(limit, reach);
    if (past === null) continue;
    if (axis !== 'Z' || past.limit !== limit.max) return null;
    over = past.at - past.limit;
  }
  return { over, bottom };
}

function* lowerZeroCures(s: SessionState, { extents, lines }: SanitizeResult, limits: Limits): Generator<void, boolean> {
  const z = limits.Z;
  const start = liveStart(s);
  const tool = start.machine?.Z;
  if (z.kind !== 'set' || tool === undefined || pastLimit(z, { min: tool, max: tool }) !== null) return false;
  let lower = 0;
  let bottom = Infinity;
  let scanned = 0;
  for (const { extent } of extents) {
    if (++scanned % 64 === 0) yield;
    const past = pastTop(extent, limits);
    if (past === null) return false;
    lower = Math.max(lower, past.over);
    bottom = Math.min(bottom, past.bottom);
  }
  if (z.min !== null && bottom - lower < z.min - z.slack) return false;
  return lower > 0 && (yield* followsZero(lines, start));
}

/** The travel check with its block marked `lowerZero` when a lower Z zero alone cures it. `axes` as for the check. */
export function* markLowerZero(s: SessionState, result: SanitizeResult, travel: TravelCheck, axes: SessionState): Generator<void, TravelCheck> {
  if (travel.block === null || result.report.blocked) return travel;
  const cures = yield* lowerZeroCures(s, result, travelLimits(axes));
  return cures ? { ...travel, block: { ...travel.block, lowerZero: true } } : travel;
}
