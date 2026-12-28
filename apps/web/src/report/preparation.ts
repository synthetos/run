import { EXCERPT_RADIUS, gcodeComments, latin1Text, transcriptExcerpt, type GcodeExcerpt } from './collect.ts';
import { redactText } from './redact.ts';
import { makeZip } from './zip.ts';
import { lineSpans, lineText } from '../gcode-worker/lines.ts';
import type { OpenFile } from '../workspace/fileBridge.ts';
import type { GcodeFacts, GcodeScope } from './items.ts';

interface Interval {
  from: number;
  to: number;
  total: number;
  line: number | null;
}
interface Program {
  bytes: Uint8Array;
  name: string;
  interval?: Interval;
  line: number | null;
  scope: GcodeScope;
  id?: string | undefined;
}
export interface Prepared {
  facts: GcodeFacts;
  whole?: Blob;
}
export type ReportWork =
  | { job: 'file'; program: Program }
  | { job: 'tail'; jsonl: string; id?: string | undefined }
  | { job: 'zip'; entries: readonly { name: string; data: string | Uint8Array | Blob }[]; date: Date };

function range(total: number, line: number | null): Interval {
  const at = line === null || !Number.isFinite(line) ? null : Math.min(Math.max(1, Math.round(line)), Math.max(1, total));
  const from = at === null ? 1 : Math.max(1, at - EXCERPT_RADIUS);
  const to = Math.min(total, at === null ? EXCERPT_RADIUS * 2 + 1 : at + EXCERPT_RADIUS);
  return { from, to, total, line: at };
}

/** Use the preview's byte offsets. A subarray alone would clone the entire backing store. */
export function programInput(file: OpenFile, line: number | null, scope: GcodeScope, id?: string): Program {
  const { name, bytes } = file;
  const spans = file.preview?.spans;
  if (scope === 'whole' || !spans?.length) return { name, bytes, line, scope, id };
  const interval = range(spans.length / 2, line);
  const start = spans[2 * (interval.from - 1)];
  // Include the final terminator for an empty last line, without including the next line.
  const stop = spans[2 * interval.to] ?? bytes.length;
  return { name, bytes: bytes.slice(start, stop), interval, line, scope, id };
}

function excerptOf(input: Program): GcodeExcerpt {
  const spans = lineSpans(input.bytes);
  const interval = input.interval ?? range(spans.length / 2, input.line);
  const first = input.interval ? 0 : interval.from - 1;
  const rows: string[] = [];
  for (let i = interval.from; i <= interval.to; i++) {
    const prefix = String(i).padStart(String(interval.to).length, ' ');
    rows.push(`${prefix}${i === interval.line ? '>' : ' '} ${lineText(input.bytes, spans, first + i - interval.from)}`);
  }
  return { ...interval, text: rows.join('\n') };
}

export function prepareFile(input: Program): Prepared {
  const ids = [input.id];
  const excerpt = excerptOf(input);
  const whole = input.scope === 'whole' ? latin1Text(input.bytes) : null;
  const comments = gcodeComments(whole ?? excerpt.text).map(c => redactText(c, ids));
  const facts = { name: redactText(input.name, ids), comments, scope: input.scope,
    excerpt: { ...excerpt, text: redactText(excerpt.text, ids) } };
  return whole === null ? { facts } : { facts, whole: new Blob([redactText(whole, ids)]) };
}

export async function prepareReportWork(work: ReportWork) {
  switch (work.job) {
    case 'file': return prepareFile(work.program);
    case 'tail': return transcriptExcerpt(work.jsonl, [work.id]);
    case 'zip': {
      const entries = await Promise.all(work.entries.map(async ({ name, data }) => ({
        name, date: work.date, data: data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data,
      })));
      return new Blob([makeZip(entries) as BlobPart], { type: 'application/zip' });
    }
  }
}
