/** Iteration over G-code text, individual lines and streamed chunks. */
import { parseLine, type ParsedLine } from './parseLine.ts';

export { parseLine, codeOf, type ParseError, type ParsedLine, type Word } from './parseLine.ts';

/** Parses a whole text or a sequence of lines. */
export function* parseLines(input: string | Iterable<string>): Generator<ParsedLine> {
  const lines = typeof input === 'string' ? input.split(/\r\n|\r|\n/) : input;
  let lineNo = 0;
  for (const line of lines) yield parseLine(line, ++lineNo);
}

/**
 * Parses a stream of text chunks (for example `File.stream()` through a
 * `TextDecoderStream`). Lines end at CR, LF or CRLF, also when the CR and the
 * LF arrive in different chunks. A final line without a terminator is parsed;
 * an empty final line after a terminator is not.
 */
export async function* parseStream(chunks: AsyncIterable<string>): AsyncGenerator<ParsedLine> {
  let carry = '';
  let lineNo = 0;
  let pendingCr = false;
  for await (const chunk of chunks) {
    let text = chunk;
    if (pendingCr && text.startsWith('\n')) text = text.slice(1);
    pendingCr = false;
    text = carry + text;
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      if (ch !== 10 && ch !== 13) continue;
      yield parseLine(text.slice(start, i), ++lineNo);
      if (ch === 13 && i + 1 === text.length) pendingCr = true;
      else if (ch === 13 && text.charCodeAt(i + 1) === 10) i++;
      start = i + 1;
    }
    carry = text.slice(start);
  }
  if (carry !== '') yield parseLine(carry, ++lineNo);
}
