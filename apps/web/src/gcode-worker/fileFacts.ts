import { fileStock, type FileStock } from './fileStock.ts';
import { operationHeadings } from './headings.ts';
import { lineSpans } from './lines.ts';
import { parseLine } from '@synthetos/gcode';
import type { ProgramReport } from '@synthetos/advisor';
import type { PreviewSegments } from '@synthetos/gcode';
import { SEGMENT } from '@synthetos/gcode-view';

export interface FileFacts {
  readonly depths?: readonly OperationDepth[];
  readonly stock?: FileStock;
  readonly toolChanges: readonly { readonly line: number; readonly tool: number | null }[];
  /** Lines the job stops at until Resume: M0 and M60. M1 never stops it (the board skips it, or Run leaves it out). */
  readonly programStops?: readonly number[];
  readonly toolRuns: readonly { readonly tool: number | null; readonly speeds: readonly number[] }[];
  readonly tools: readonly number[];
  readonly spindle: readonly number[];
  readonly operations: readonly { readonly line: number; readonly name: string }[];
}

/**
 * Facts from the file text for the job card: M6 lines with their T word (the same line or the
 * last T before it), the S words, and CAM headings. Read only; bounded to the first
 * 400 000 lines.
 */
export function fileFacts(bytes: Uint8Array, headings?: FileFacts['operations']): FileFacts {
  const source = bytes.subarray(0, 16_000_000);
  const text = new TextDecoder().decode(source);
  const lines = text.split(/\r\n|\n\r|[\r\n]/, 400_000);
  const toolChanges: { line: number; tool: number | null }[] = [];
  const programStops: number[] = [];
  const tools = new Set<number>();
  const spindle = new Set<number>();
  const operations = headings ?? operationHeadings(source, lineSpans(source).subarray(0, 800_000));
  const events: ToolEvent[] = [];
  let lastT: number | null = null;
  lines.forEach((raw, i) => {
    if (!/[tms]/i.test(raw)) return;
    const { words } = parseLine(raw);
    const tool = words.find(w => w.letter === 'T' && Number.isInteger(w.value) && w.value >= 0);
    if (tool) {
      lastT = tool.value;
      tools.add(lastT);
    }
    const rpm = words.find(w => w.letter === 'S' && w.value >= 0)?.value ?? null;
    if (rpm !== null) spindle.add(rpm);
    const change = words.some(w => w.letter === 'M' && w.value === 6);
    if (tool || change || rpm !== null) events.push({ tool: lastT, change, rpm });
    if (change) toolChanges.push({ line: i + 1, tool: lastT });
    if (words.some(w => w.letter === 'M' && (w.value === 0 || w.value === 60))) programStops.push(i + 1);
  });
  // A truncated scan cannot rule out later changes of units.
  const stock = bytes.length === source.length && lines.length < 400_000 ? fileStock(lines) : null;
  return { ...(stock ? { stock } : {}), toolChanges, programStops, toolRuns: groupSpeeds(events, toolChanges.length > 0), tools: [...tools].sort((a, b) => a - b), spindle: [...spindle].sort((a, b) => a - b), operations };
}

interface ToolEvent {
  tool: number | null;
  change: boolean;
  rpm: number | null;
}

// With M6, a T word can preselect the *next* tool. Do not assign a speed to
// that tool until the change. Without M6 the file's T words are the only labels.
function groupSpeeds(events: ToolEvent[], explicitChanges: boolean): FileFacts['toolRuns'] {
  const runs: { tool: number | null; speeds: number[] }[] = [];
  let active: number | null = null;
  for (const { tool, change, rpm } of events) {
    if (change || !explicitChanges) active = tool;
    else if (rpm === null) continue;
    let run = runs.at(-1);
    if (!run || run.tool !== active) {
      run = { tool: active, speeds: [] };
      runs.push(run);
    }
    if (rpm !== null && run.speeds.at(-1) !== rpm) run.speeds.push(rpm);
  }
  return runs;
}

export interface OperationDepth {
  readonly name: string;
  readonly tool: number | null;
  readonly z: number;
}

/** Source spans may interleave. Scan only the sent vertices of each span, including both endpoints. */
export function operationDepths(path: PreviewSegments, lines: Uint32Array, operations: ProgramReport['operations']): OperationDepth[] {
  const spans = operations.flatMap((op, index) => op.spans.map(s => ({ ...s, index }))).sort((a,b) => a.fromLine-b.fromLine);
  const lows = operations.map(() => Infinity);
  let i = 0;
  for (const { fromLine, toLine, index } of spans) {
    while (i < lines.length && lines[i]! < fromLine) i++;
    const start = path.lineToVertex[i] ?? 0;
    while (i < lines.length && lines[i]! <= toLine) i++;
    const end = path.lineToVertex[i] ?? start;
    for (let v = Math.max(1,start); v < end; v++) {
      if (path.kinds[v] !== SEGMENT.FEED && path.kinds[v] !== SEGMENT.ARC) continue;
      lows[index] = Math.min(lows[index]!, path.vertices[v*3-1]!, path.vertices[v*3+2]!);
    }
  }
  return operations.flatMap(({ name, tool }, index) => Number.isFinite(lows[index]) ? [{ name, tool, z: lows[index]! }] : []);
}
