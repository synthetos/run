/**
 * The coordinate system a line of the open file is in, by the last G54 to G59 up to it. Words for the Run list only:
 * nothing is decided by it.
 */
import { lineText } from '../../gcode-worker/lines.ts';

const COMMENTS = /\([^)]*\)|;.*$/g;
const SYSTEM = /G0*(5[4-9])(?![\d.])/gi;

export function systemAtLine({ bytes, spans }: { readonly bytes: Uint8Array; readonly spans: Uint32Array }, line: number): string | null {
  for (let i = Math.min(line, spans.length / 2) - 1; i >= 0; i--) {
    const last = [...lineText(bytes, spans, i).replace(COMMENTS, '').replace(/\s/g, '').matchAll(SYSTEM)].at(-1);
    if (last) return `G${last[1] as string}`;
  }
  return null;
}
