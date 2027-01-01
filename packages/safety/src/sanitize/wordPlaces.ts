/**
 * Which axes stand where a word of this file has put them, and what follows for the end point of an arc.
 *
 * The board works out the target of G1 and of G2 with the same float32 sum: offset + millimetres(word), then + the tool
 * offset (@cite EN cm_coords.c `cm_set_model_target`), and its position after a move is a copy of that target (@cite EN
 * cm_coords.c `cm_finalize_move`). So:
 * - the same digits in the same state give the same number, bit for bit: an arc that ends at them is a full circle;
 * - two different words differ by their own difference and a few roundings. What the board printed, and the size of the
 *   offsets, cancel out.
 *
 * The same digits, not the same value: the board reads `X380.7` and `X380.70` as two different numbers (avr-libc
 * strtod multiplies the digits by a power of ten for the decimals written; measured in simavr, 2027-01-01).
 *
 * Both hold only while nothing else has moved the axis or changed an offset. Every line that may have done so takes the
 * words away, and a code that is not listed here counts as one that may have.
 *
 * Pure. Used by the check (analyze/arc.ts) and by the preview (gcode interpreter/arcs.ts): they must decide alike.
 */
import { F32_ABSOLUTE_ERROR_MM, type WordEnd } from './arc-model.ts';
import type { Axis } from './types.ts';

type Units = 'G20' | 'G21';

/** An axis word: its digits as written, without spaces, and their value. */
export interface PlacedWord {
  readonly text: string;
  readonly value: number;
}

/** The word in G90 that put the axis where it is. An axis that is not listed came there some other way. */
export type WordPlaces = Readonly<Partial<Record<Axis, PlacedWord & { readonly units: Units }>>>;

/** The codes that move no axis except by the words of their own line, and change no offset. */
const KEEPS: ReadonlySet<string> = new Set([
  'G0', 'G1', 'G2', 'G3', 'G4', 'G17', 'G18', 'G19', 'G20', 'G21', 'G40', 'G61', 'G61.1', 'G64', 'G80', 'G90', 'G90.1', 'G91.1', 'G94',
  'M3', 'M4', 'M5', 'M7', 'M8', 'M9',
]);

/** Stops after the move of their line. */
const STOPS: ReadonlySet<string> = new Set(['M0', 'M1', 'M2', 'M30', 'M60']);

/** What is left of the words when a line with these codes begins. */
export function placesBefore(places: WordPlaces, codes: readonly string[]): WordPlaces {
  return codes.every((code) => KEEPS.has(code)) ? places : {};
}

interface MovedLine {
  readonly codes: readonly string[];
  /** The axis words of the line. */
  readonly words: ReadonlyMap<Axis, PlacedWord>;
  readonly units: Units;
  /** G90, and not G53. */
  readonly absolute: boolean;
  /** Axes written anew when the line is sent in pieces: the board stands at that number, not at a word of the file. */
  readonly rewritten?: readonly Axis[];
}

/** The words after a move that the board takes. `places` are those from before its line (placesBefore). */
export function placesAfter(places: WordPlaces, { codes, words, units, absolute, rewritten = [] }: MovedLine): WordPlaces {
  if (codes.some((code) => STOPS.has(code))) return {};
  const next: { -readonly [A in keyof WordPlaces]: WordPlaces[A] } = { ...places };
  for (const axis of rewritten) delete next[axis];
  for (const [axis, { text, value }] of words) {
    if (absolute) next[axis] = { text, value, units };
    else delete next[axis];
  }
  return next;
}

interface ArcLine {
  readonly plane: readonly [Axis, Axis];
  readonly words: ReadonlyMap<Axis, PlacedWord>;
  readonly units: Units;
  /** The largest number in the sums of start and end: offsets, work and machine coordinates (mm). */
  readonly reachMm: number;
  /** A tool offset stands on one of the two axes, or may. */
  readonly toolOffset: boolean;
}

/** One float32 rounding at most, as a part of the number. */
const ROUNDING = 2 ** -24;

/** What one sum is rounded by at most: half the step between two float32 numbers of this size. */
function halfStep(mm: number): number {
  return 2 ** Math.floor(Math.log2(mm)) * ROUNDING;
}

/**
 * How many times the worst case is taken. Every rounding is counted from the source, and they are added as if all went
 * the same way as far as they can. The factor is for what is not counted: the end less the start and less the centre,
 * which the board rounds to the size of the arc.
 */
const MARGIN = 2;

/** The board keeps no more digits than fit in 32 bits. */
const MAX_DIGITS = 9;

/**
 * The roundings in reading a word: the digits as one whole number, then a multiplication by 0.1, 0.01, 0.0001 and so on
 * for each bit of the number of decimals, where the factor and the product are each rounded. Null: too many digits.
 */
export function readRoundings(text: string): number | null {
  const [whole = '', decimals = ''] = text.replace(/[^\d.]/g, '').split('.');
  if (whole.length + decimals.length > MAX_DIGITS) return null;
  let factors = 0;
  for (let left = decimals.length; left > 0; left >>= 1) factors += left & 1;
  return 1 + 2 * factors;
}

/**
 * Null when the words do not say it: an axis came to its place some other way, or by a word in the other unit. An axis
 * that is not written on the arc stays exactly where it is (@cite EN cm_coords.c `copy_vector` of the last position).
 */
export function wordEnd(places: WordPlaces, arc: ArcLine): WordEnd | null {
  const { plane, words, units } = arc;
  let errorMm: number | null = 0;
  for (const axis of plane) {
    const word = words.get(axis);
    if (word === undefined) continue;
    const place = places[axis];
    if (place === undefined || place.units !== units) return null;
    if (place.text === word.text) continue;
    const own = differenceError(place, word, arc);
    errorMm = own === null || errorMm === null ? null : Math.max(errorMm, own);
  }
  return errorMm === null ? null : { same: errorMm === 0, errorMm };
}

/** Each of the two targets: the word as read, its millimetres (G20), the offset added, the tool offset added. */
function differenceError(from: PlacedWord, to: PlacedWord, { units, reachMm, toolOffset }: ArcLine): number | null {
  let error = 2 * (toolOffset ? 2 : 1) * halfStep(reachMm);
  for (const { text, value } of [from, to]) {
    const read = readRoundings(text);
    if (read === null) return null;
    const mm = Math.abs(value) * (units === 'G20' ? 25.4 : 1);
    error += (read + (units === 'G20' ? 1 : 0)) * ROUNDING * mm;
  }
  return MARGIN * error + F32_ABSOLUTE_ERROR_MM;
}
