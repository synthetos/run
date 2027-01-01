/** The words that put the axes where they are, kept line by line, and the end of an arc by them (wordPlaces.ts). */
import type { PLANES, Plane, WordEnd } from '../arc-model.ts';
import type { Word } from '../lex.ts';
import type { Axis } from '../types.ts';
import { placesAfter, wordEnd, type PlacedWord } from '../wordPlaces.ts';
import { type ModelContext } from './context.ts';

interface ArcWords {
  readonly p: (typeof PLANES)[Plane];
  readonly params: ReadonlyMap<string, Word>;
  readonly units: 'G20' | 'G21' | null;
  /** G90 with a centre in I, J, K. */
  readonly applies: boolean;
  /** G90.1: the centre comes from the work offset and the position, with roundings that are not counted here. */
  readonly absoluteCentre: boolean;
  /** The largest number on the two axes at the start, and how far the end is from it (mm). */
  readonly reachMm: number;
}

/** Undefined when the words do not decide this arc: it is then judged by the positions, as any other. */
export function arcWordEnd(ctx: ModelContext, { p, params, units, applies, absoluteCentre, reachMm }: ArcWords): WordEnd | undefined {
  if (!applies || units === null || ctx._job.arcCoincidence !== 'position') return undefined;
  const plane = [p.a0, p.a1] as const;
  const words = axisWordsOf(plane.flatMap((axis) => params.get(axis) ?? []));
  if (words.size === 0) return undefined;
  const tool = plane.flatMap((axis) => ctx.toolOffset[axis] ?? []);
  // A tool offset that is not known has no size to round by.
  if (tool.length < plane.length) return undefined;
  const toolMm = Math.max(...tool.map(Math.abs));
  const end = wordEnd(ctx._places, { plane, words, units, reachMm: reachMm + toolMm, toolOffset: toolMm !== 0 });
  if (end === null) return undefined;
  // Turns on top of a full circle are not checked on a board.
  const left = end.same ? params.has('P') : absoluteCentre;
  return left ? undefined : end;
}

interface MoveOfLine {
  readonly codes: readonly { readonly code: string }[];
  readonly axisWords: readonly Word[];
  readonly units: 'G20' | 'G21' | null;
  readonly absolute: boolean;
  /** The plane axes of an arc that is sent in pieces: each piece writes both. */
  readonly rewritten: readonly Axis[];
}

/** After G0 to G3. An axis whose place is not known any more has no word either. */
export function keepPlaces(ctx: ModelContext, { codes, axisWords, units, absolute, rewritten }: MoveOfLine): void {
  const known = axisWords.every((w) => ctx.work[w.letter as Axis] !== null);
  ctx._places = placesAfter(ctx._places, {
    codes: codes.map(({ code }) => code),
    words: axisWordsOf(axisWords),
    units: units ?? 'G21',
    absolute: absolute && units !== null && known,
    rewritten,
  });
}

function axisWordsOf(words: readonly Word[]): Map<Axis, PlacedWord> {
  return new Map(words.map((w) => [w.letter as Axis, w]));
}
