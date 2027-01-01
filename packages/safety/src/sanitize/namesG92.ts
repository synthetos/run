/** Whether a line that is sent names a G92 code (G92, G92.1, G92.2, G92.3), in any spelling the board takes. */
import { canonicalCode, lexLine } from './lex.ts';

/** Looked at first: a job can have a million lines, and nearly none of them holds these two digits in a row. */
const DIGITS = /9\s*2/;

export function namesG92(body: string): boolean {
  if (!DIGITS.test(body)) return false;
  const lexed = lexLine(body);
  // A line that cannot be read may hold one.
  return lexed.kind !== 'ok' || lexed.words.some((word) => /^G92(\.|$)/.test(canonicalCode(word) ?? ''));
}

/** Whether a line that is sent sets a G92: the plain code with an axis word. Without one the board changes nothing. */
export function setsG92(body: string): boolean {
  if (!DIGITS.test(body)) return false;
  const lexed = lexLine(body);
  return lexed.kind === 'ok' && lexed.words.some((word) => canonicalCode(word) === 'G92') && lexed.words.some(({ letter }) => /[XYZABC]/.test(letter));
}
