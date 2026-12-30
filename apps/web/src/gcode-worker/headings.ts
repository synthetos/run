/** CAM comments name cuts for Check and Analyze. Nothing here feeds the interpreter. */
import { parseLine } from '@synthetos/gcode';
import type { OperationHeading } from '@synthetos/advisor';
import { lineText } from './lines.ts';

const COMMENT = /^\s*(?:N\d+\s*)?(?:\(([^()]{1,200})\)\s*|;(.{1,200}))$/i;
const EXPLICIT = /^(?:begin operation|operation|toolpath(?: name)?|no\.\s*\d+)\s*:\s*-?\s*(.+)$/i;
const SKIP = /^(?:T\d+\b|TC(?:$|:)|tool(?:\b|\d)|stock|machine units|change tool|fixture\b|finish operation|project\b|created |generated |exported |design file|post processor|output time|begin\b|end\b|machining time|required tools|units\b|material\b|[\d.]+$)/i;
const CUTTER = /^(?:mm\b|inch(?:es)?(?:$|\s+(?:drill|bit|mill|end|stock|tool|cutter)\b)|x\s*\d|ball nose\b|flat end mill\b|drill bit\b|v-bit\b|[\d.]+\s*(?:mm|in)\b)/i;
const FUSION = /^(?:(?:2D|3D)\s+)?(?:pocket|adaptive|contour|face|drill|bore|trace|slot|chamfer|parallel|scallop|engrave|ramp|helix)(?:\b|\d)/i;
export const MAX_HEADINGS = 500;

function heading(text: string, inline = false) {
  const match = COMMENT.exec(text);
  const body = (match?.[1] ?? match?.[2] ?? '').trim();
  if (inline && !EXPLICIT.test(body)) return null;
  return classify(body);
}

function classify(body: string) {
  const explicit = EXPLICIT.exec(body)?.[1];
  const numbered = /^\d{1,3}\s+([^()-]+)/.exec(body)?.[1];
  const name = (explicit ?? numbered ?? body.split(':')[0] ?? '').trim().slice(0, 60);
  if (!name || SKIP.test(explicit ?? body) || SKIP.test(name)) return null;
  if (CUTTER.test(name)) return null;
  const direct = !!explicit || !!numbered || FUSION.test(body);
  // A bare title near M6 could be a program banner, a tool description or a stock note.
  if (!direct && !/:\s*T\d+\b/i.test(body)) return null;
  return { name, direct };
}

// Avoid decoding every numbered motion line on Vectric files.
function isComment(bytes: Uint8Array, at: number, end: number): boolean {
  if (bytes[at] === 78 || bytes[at] === 110) {
    at++;
    while (at < end && bytes[at]! >= 48 && bytes[at]! <= 57) at++;
    while (at < end && (bytes[at] === 32 || bytes[at] === 9)) at++;
  }
  return at < end && (bytes[at] === 40 || bytes[at] === 59);
}

function hasComment(bytes: Uint8Array, at: number, end: number): boolean {
  for (; at < end; at++) {
    if (bytes[at] === 40 || bytes[at] === 59) return true;
  }
  return false;
}

// Only explicit labels on an M6 line qualify, never a cutter description.
function changeHeading(text: string, line: number, pending: OperationHeading | null) {
  const start = text.search(/[;(]/);
  if (!parseLine(text).words.some(w => w.letter === 'M' && w.value === 6)) return null;
  const inline = start < 0 ? null : heading(text.slice(start), true);
  return inline?.direct ? { line, name: inline.name } : pending;
}

function skipSpace(bytes: Uint8Array, at: number, end: number) {
  while (at < end && (bytes[at] === 32 || bytes[at] === 9)) at++;
  return at;
}

export function operationHeadings(bytes: Uint8Array, spans: Uint32Array): OperationHeading[] {
  const out: OperationHeading[] = [];
  const lines = spans.length / 2;
  let named = false;
  let pending: { line: number; name: string } | null = null;
  for (let i = 0; i < lines && out.length < MAX_HEADINGS; i++) {
    const end = spans[i * 2 + 1]!;
    const at = skipSpace(bytes, spans[i * 2]!, end);
    if (at >= end) continue;
    if (isComment(bytes, at, end)) {
      const text = lineText(bytes, spans, i);
      const title = heading(text);
      if (title?.direct) {
        out.push({ line: i + 1, name: title.name });
        named = true;
        pending = null;
      } else if (title && !named) pending = { line: i + 1, name: title.name };
      continue;
    }
    named = false;
    if (pending && i + 1 - pending.line > 3) pending = null;
    if (!pending && !hasComment(bytes, at, end)) continue;
    const change = changeHeading(lineText(bytes, spans, i), i + 1, pending);
    if (!change) continue;
    out.push(change);
    pending = null;
  }
  return out;
}

/** CAM programs a file's header comments may name, and the name Analyze uses for each. */
const CAMS: readonly (readonly [RegExp, string])[] = [
  [/\bfusion\b|autodesk/i, 'Fusion'],
  [/vcarve|aspire|vectric/i, 'Vectric'],
  [/carbide\s*create/i, 'Carbide Create'],
  [/estlcam/i, 'Estlcam'],
  [/freecad/i, 'FreeCAD'],
  [/easel/i, 'Easel'],
];
/** Only this many first lines are read for the CAM's name. */
const HEADER_LINES = 30;

/** The CAM program the file's header comments name, or null. */
export function camName(bytes: Uint8Array, spans: Uint32Array): string | null {
  const lines = Math.min(HEADER_LINES, spans.length / 2);
  for (let i = 0; i < lines; i++) {
    const text = lineText(bytes, spans, i);
    if (!text.includes('(') && !text.includes(';')) continue;
    for (const [re, name] of CAMS) if (re.test(text)) return name;
  }
  return null;
}
