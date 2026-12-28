import { trimSteps } from './text.ts';
import { complete } from './stages.ts';
/**
 * Word lexer for one line of job G-code, after comments are stripped
 * (SAFETY §4.7 step 6).
 *
 * It reads a line the way TinyG does: whitespace is ignored everywhere
 * (`X 1 0` is X10), letters are case-insensitive, and a word is a letter
 * followed by a decimal number (@cite EN gcode_parser.c `_normalize_gcode_block`,
 * `_get_next_gcode_word`). It is stricter than the firmware wherever the
 * firmware is lenient: there is no exponent (`E` is a word letter, E159), no
 * `inf`/`nan`/hex, and any character outside letters, digits, `+`, `-`, `.`,
 * space and tab is refused, because the firmware's normaliser once spliced
 * digits across such characters (E161, PN §9.3).
 */

export interface Word {
  /** Upper-case letter. */
  readonly letter: string;
  /** The number as written, whitespace removed (`-1.50`). */
  readonly text: string;
  readonly value: number;
  /** Index of the letter in the line. */
  readonly start: number;
  /** Index one past the last character of the number. */
  readonly end: number;
}

export type LexResult =
  | { readonly kind: 'ok'; readonly words: readonly Word[] }
  | { readonly kind: 'invalidCharacter'; readonly char: string }
  | { readonly kind: 'malformed'; readonly detail: string };

const ALLOWED = /^[A-Za-z0-9+\-. \t]$/;

/** Lexes a comment-free line into words. */
export function lexLine(line: string): LexResult {
  return complete(lexSteps(line));
}

// Validate before tokenising so a later invalid character still outranks an earlier malformed word.
export function* lexSteps(line: string): Generator<void, LexResult> {
  for (let i = 0; i < line.length; i++) {
    if (i > 0 && i % 4096 === 0) yield;
    const c = line.charAt(i);
    if (!ALLOWED.test(c)) return { kind: 'invalidCharacter', char: c };
  }
  const words: Word[] = [];
  let i = 0;
  while (i < line.length) {
    if (i > 0 && i % 4096 === 0) yield;
    const letter = line.charAt(i).toUpperCase();
    if (letter === ' ' || letter === '\t') { i++; continue; }
    if (!/^[A-Z]$/.test(letter)) return { kind: 'malformed', detail: `"${letter}" where a word letter was expected` };
    const word = yield* decimal(line, i, letter);
    if ('detail' in word) return word;
    words.push(word);
    i = word.end;
  }
  return { kind: 'ok', words };
}

function* decimal(line: string, start: number, letter: string): Generator<void, Word | Extract<LexResult, { kind: 'malformed' }>> {
  let dot = false;
  let digits = false;
  let text = '';
  let end = start + 1;
  for (let i = end; i < line.length; i++) {
    if (i % 4096 === 0) yield;
    const c = line.charAt(i);
    if (c === ' ' || c === '\t') continue;
    if (c >= '0' && c <= '9') digits = true;
    else if (c === '.' && !dot) dot = true;
    else if (text !== '' || (c !== '-' && c !== '+')) break;
    text += c;
    end = i + 1;
  }
  if (!digits) return { kind: 'malformed', detail: `${letter} has no number` };
  const value = Number(text);
  if (!Number.isFinite(value)) return { kind: 'malformed', detail: `${letter} is out of range` };
  return { letter, text, value, start, end };
}

/**
 * The canonical code for a G or M word: the integer part without leading
 * zeros and, if the fraction has a non-zero digit, the fraction without
 * trailing zeros (`G01` → `G1`, `G1.0` → `G1`, `G92.10` → `G92.1`). This is
 * how EN counts significant decimals (@cite EN gcode_parser.c `_get_next_gcode_word`, E150).
 * A negative or signed code returns undefined (never supported).
 */
export function canonicalCode(word: Word): string | undefined {
  if (word.text.startsWith('-') || word.text.startsWith('+')) return undefined;
  const [intPart = '', fracPart = ''] = word.text.split('.');
  const int = intPart.replace(/^0+(?=\d)/, '') || '0';
  const frac = fracPart.replace(/0+$/, '');
  return frac === '' ? `${word.letter}${int}` : `${word.letter}${int}.${frac}`;
}

/** Removes the given words from the line text, with the whitespace after each, and trims the result. */
export function removeWords(line: string, words: readonly Word[]): string {
  return complete(removeSteps(line, [...words].sort((a, b) => a.start - b.start), []));
}

/** N words already have source order. Merge the one optional stop without sorting the whole line. */
export function* removeSteps(line: string, words: readonly Word[], stops: readonly Word[]): Generator<void, string> {
  let extra = stops[0];
  if (!words.length && !extra) return line;
  let out = '';
  let pos = 0;
  let index = 0;
  while (index < words.length || extra) {
    const next = words[index];
    let w: Word;
    if (extra && (!next || extra.start < next.start)) { w = extra; extra = undefined; }
    else w = words[index++] as Word;
    out += line.slice(pos, w.start);
    pos = w.end;
    if (index % 256 === 0) yield;
    while (line[pos] === ' ' || line[pos] === '\t') if (++pos % 4096 === 0) yield;
  }
  return yield* trimSteps(out + line.slice(pos));
}
