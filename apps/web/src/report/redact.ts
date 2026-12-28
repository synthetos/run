/**
 * Redaction for problem reports (REPORT_A_PROBLEM §4, §6). It runs before the
 * preview, so the preview shows exactly what would be posted.
 *
 * A board's `id` is unique to its chip and identifies the board (and so its
 * owner) for life. Every copy of it is replaced with `0X0000-XXX`, as in
 * B-PROBE-1: the exact id the session read, any JSON `"id"` value, and
 * anything shaped like a TinyG id (`2X4D54-KRT`), in case a transcript holds
 * one the session never parsed.
 */

export const REDACTED_ID = '0X0000-XXX';

/** TinyG's id shape: two characters, four digits, a dash, three characters. */
const ID_SHAPE = /\b[0-9A-Z]{2}[0-9A-F]{4}-[0-9A-Z]{3}\b/g;
/** A JSON `"id"` member with a string value (`{"r":{"id":"…"}}`). */
const JSON_ID = /("id"\s*:\s*)"(?:[^"\\]|\\.)*"/g;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `text` with every known id, every JSON `"id"` value and every id-shaped word replaced. */
export function redactText(text: string, ids: readonly (string | null | undefined)[] = []): string {
  let out = text;
  for (const id of ids) {
    if (typeof id !== 'string') continue;
    const trimmed = id.trim();
    if (trimmed.length < 3 || trimmed === REDACTED_ID) continue;
    out = out.replace(new RegExp(escapeRegExp(trimmed), 'g'), REDACTED_ID);
  }
  out = out.replace(JSON_ID, `$1"${REDACTED_ID}"`);
  return out.replace(ID_SHAPE, REDACTED_ID);
}

/** A value with every string inside it redacted (objects and arrays copied). */
export function redactValue(value: unknown, ids: readonly (string | null | undefined)[] = []): unknown {
  if (typeof value === 'string') return redactText(value, ids);
  if (Array.isArray(value)) return value.map((v) => redactValue(v, ids));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = k === 'id' && typeof v === 'string' ? REDACTED_ID : redactValue(v, ids);
    return out;
  }
  return value;
}

interface Span { start: number; end: number }

/** Match before adding timestamps. A worker-supplied tail can start partway
 * through a known ID, with no preceding bytes available to this worker. */
function wireSpans(text: string, ids: readonly (string | undefined)[], clipped: boolean): Span[] {
  const spans: Span[] = [];
  for (const value of ids) {
    const id = value?.trim();
    if (!id || id.length < 3 || id === REDACTED_ID) continue;
    if (clipped) {
      for (let i = 1; i < id.length; i++) {
        if (!text.startsWith(id.slice(i))) continue;
        spans.push({ start: 0, end: id.length - i });
        break;
      }
    }
    for (const match of text.matchAll(new RegExp(escapeRegExp(id), 'g'))) {
      spans.push({ start: match.index, end: match.index + id.length });
    }
  }
  for (const match of text.matchAll(JSON_ID)) {
    spans.push({ start: match.index + match[1]!.length + 1, end: match.index + match[0].length - 1 });
  }
  for (const match of text.matchAll(ID_SHAPE)) {
    spans.push({ start: match.index, end: match.index + match[0].length });
  }
  return spans.sort((a, b) => a.start - b.start || b.end - a.end);
}

/** Keep row boundaries in original coordinates even when replacement lengths
 * differ. Emit the marker only on the first visible row of each match. */
export function redactWire(rows: string[], ids: readonly (string | undefined)[], skip: number, clipped: boolean): string[] {
  const spans = wireSpans(rows.join(''), ids, clipped);
  let offset = 0;
  let index = 0;
  let covered = -1;
  return rows.map((row, i) => {
    const start = offset;
    offset += row.length;
    if (i < skip) return '';
    let pos = Math.max(start, covered);
    let out = '';
    while (index < spans.length && spans[index]!.start < offset) {
      const span = spans[index++]!;
      if (span.end <= start) continue;
      if (span.start >= covered) out += row.slice(pos - start, Math.max(0, span.start - start)) + REDACTED_ID;
      covered = Math.max(covered, span.end);
      pos = Math.max(pos, covered);
    }
    return out + row.slice(pos - start);
  });
}
