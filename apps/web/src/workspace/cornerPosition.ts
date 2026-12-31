/**
 * Stock and fixture positions as the Setup view shows them: the front-left
 * corner of the footprint, from the bed's front-left corner. The stored
 * `position` stays the footprint's centre, so saved jobs need no migration
 * and a resize keeps the corner (the centre moves).
 */
import type { Fixture } from '@synthetos/library';
import { stockFootprint, withoutBoardCorner, withSetup, type Job } from './jobModel.ts';

type Stock = Job['setup']['stock'];
export type Corner = { readonly x: number; readonly y: number };

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** The stock footprint's front-left corner (a round stock's bounding square). */
export function stockCorner(stock: Stock): Corner {
  const f = stockFootprint(stock);
  return { x: round3(f.x0), y: round3(f.y0) };
}

/** The stock moved so its corner is at `corner` (either axis); the size is unchanged. */
export function stockWithCorner(stock: Stock, corner: Partial<Corner>): Stock {
  const f = stockFootprint(stock);
  return { ...stock, position: { x: round3((corner.x ?? f.x0) + f.w / 2), y: round3((corner.y ?? f.y0) + f.d / 2) } };
}

/** The job with its stock corner typed by the user: those axes are their own plan again. */
export function withTypedCorner(job: Job, corner: Partial<Corner>): Job {
  const moved = withSetup(job, { stock: stockWithCorner(job.setup.stock, corner) });
  return { ...moved, placement: withoutBoardCorner(moved.placement, Object.keys(corner)) };
}

/** Applies a stock edit; a size or shape change keeps the corner where it is (the board is squared on it). */
export function stockWithPatch(stock: Stock, patch: Partial<Stock>): Stock {
  const next = { ...stock, ...patch };
  if (patch.position !== undefined) return next;
  const before = stockFootprint(stock);
  const after = stockFootprint(next);
  if (before.w === after.w && before.d === after.d) return next;
  return { ...next, position: { x: before.x0 + after.w / 2, y: before.y0 + after.d / 2 } };
}

function outlineSize(fixture: Fixture): { readonly w: number; readonly d: number } {
  return { w: Math.max(...fixture.outline.map((p) => p[0])), d: Math.max(...fixture.outline.map((p) => p[1])) };
}

/** The fixture footprint's front-left corner (its outline's bounding box). */
export function fixtureCorner(fixture: Fixture): Corner {
  const s = outlineSize(fixture);
  return { x: round3(fixture.position.x - s.w / 2), y: round3(fixture.position.y - s.d / 2) };
}

/** The fixture moved so its corner is at `corner` (either axis). */
export function fixtureWithCorner(fixture: Fixture, corner: Partial<Corner>): Fixture {
  const s = outlineSize(fixture);
  const at = fixtureCorner(fixture);
  return { ...fixture, position: { x: round3((corner.x ?? at.x) + s.w / 2), y: round3((corner.y ?? at.y) + s.d / 2) } };
}

/** `next` (a new outline) placed so its corner is where `old`'s corner was; `next` as given when there is no `old`. */
export function replaceFixtureKeepingCorner(old: Fixture | null, next: Fixture): Fixture {
  return old === null ? next : fixtureWithCorner(next, fixtureCorner(old));
}
