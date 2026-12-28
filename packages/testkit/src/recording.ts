/** Convert simulator transcripts and bench records to timed replay steps. */
import './marker.ts';
import type { Transcript } from './transcript.ts';

export type RecordingStep =
  /** The host must write exactly these bytes next, in one `writeLine`. */
  | { readonly expect: Uint8Array }
  /** The controller sends these bytes, `afterMs` after the previous step completed. */
  | { readonly emit: Uint8Array; readonly afterMs?: number }
  /** The link drops. */
  | { readonly disconnect: true; readonly afterMs?: number };

export interface Recording {
  readonly name: string;
  readonly steps: readonly RecordingStep[];
}

/**
 * Turn a simulator transcript into a recording: every host write becomes an
 * `expect`, every host read an `emit` at the same relative time.
 */
export function recordingFromTranscript(name: string, transcript: Transcript): Recording {
  const steps: RecordingStep[] = [];
  let last = 0;
  for (const e of transcript.entries()) {
    if (e.kind === 'host-write') {
      steps.push({ expect: e.data.slice() });
      last = e.t;
    } else if (e.kind === 'host-read') {
      steps.push({ emit: e.data.slice(), afterMs: Math.max(0, e.t - last) });
      last = e.t;
    } else if (e.kind === 'link') {
      steps.push({ disconnect: true, afterMs: Math.max(0, e.t - last) });
      last = e.t;
    }
  }
  return Object.freeze({ name, steps: Object.freeze(steps) });
}

/** One line of a JSONL bench recording: time in ms, direction from the host's view, bytes as hex. */
export interface JsonlRecordingLine {
  readonly t: number;
  readonly dir: 'tx' | 'rx';
  readonly hex: string;
}

export class RecordingFormatError extends Error {
  readonly line: number;
  constructor(line: number, message: string) {
    super(`recording line ${line}: ${message}`);
    this.name = 'RecordingFormatError';
    this.line = line;
  }
}

const HEX = /^(?:[0-9a-fA-F]{2})+$/;

/**
 * Parse a JSONL bench recording (`{"t":12.5,"dir":"tx","hex":"7b..0a"}` per
 * line). `tx` lines become `expect` steps, `rx` lines `emit` steps timed by
 * the gap to the previous line. Parsing is strict, because a recording is
 * the oracle a replay test trusts: unknown keys, a missing or non-hex
 * payload, a negative or decreasing time, or an unknown direction all throw
 * with the line number. Blank lines are skipped.
 */
export function recordingFromJsonl(name: string, jsonl: string): Recording {
  const steps: RecordingStep[] = [];
  let last = 0;
  const lines = jsonl.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = (lines[i] as string).trim();
    if (raw === '') continue;
    const n = i + 1;
    const { dir, t, data } = parseLine(raw, n, last);
    if (dir === 'tx') steps.push({ expect: data });
    else if (dir === 'rx') steps.push({ emit: data, afterMs: t - last });
    else throw new RecordingFormatError(n, `dir must be "tx" or "rx" (got ${JSON.stringify(dir)})`);
    last = t;
  }
  return Object.freeze({ name, steps: Object.freeze(steps) });
}

function parseLine(raw: string, n: number, last: number) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new RecordingFormatError(n, 'not JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new RecordingFormatError(n, 'not an object');
  const keys = Object.keys(parsed).sort().join(',');
  if (keys !== 'dir,hex,t') throw new RecordingFormatError(n, `keys must be exactly t, dir, hex (got ${keys})`);
  const { t, dir, hex } = parsed as Record<string, unknown>;
  if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) throw new RecordingFormatError(n, 't must be a finite number >= 0');
  if (t < last) throw new RecordingFormatError(n, `t ${t} is earlier than the previous line (${last})`);
  if (typeof hex !== 'string' || !HEX.test(hex)) throw new RecordingFormatError(n, 'hex must be a non-empty even-length hex string');
  const data = new Uint8Array(hex.length / 2);
  for (let b = 0; b < data.length; b++) data[b] = Number.parseInt(hex.slice(b * 2, b * 2 + 2), 16);
  return { dir, t, data };
}
