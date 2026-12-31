/**
 * Which tool carves each line (docs/design/tool-sim.md, slice 2): the
 * file's tool changes (gcode `toolChanges`), looked up in the tool table,
 * as the carve worker's per-change-point list in sent-line indices, and the
 * lines that will not be carved, with why, for the key ("Lines 12–340 not
 * carved: T3 is not in your tool table"). Pure. Display only.
 *
 * A line whose tool is unknown (no tool change before it, an M6 with no T,
 * a T number not in the tool table) carves nothing: a size is never
 * guessed. Lines before the first tool change use the tool the user chose
 * as already in the spindle (Analyze), when they chose one: their
 * statement, not a guess. Only feeds and arcs count for the note; a rapid alone is not
 * called an uncarved cut.
 */
import { NO_TOOL, type ToolChanges } from '@synthetos/gcode';
import { SEGMENT, type CarveToolTable, type SegmentList, type ToolShape } from '@synthetos/gcode-view';
import { notInTable, toolNumbered, UNNAMED_TOOL, type ToolTableEntry } from './activeTool.ts';

export interface CarvePlan {
  readonly tools: CarveToolTable;
  /** Plain notes for the key, one per run of uncarved cutting lines. */
  readonly uncarved: readonly string[];
}

/** Most uncarved runs named in the key; the rest are counted. */
export const MAX_UNCARVED_NOTES = 3;

export const NO_CHANGE_REASON = 'no tool chosen. Choose the tool in the spindle in Analyze';
export const NO_T_REASON = 'the tool change names no tool';

/** The first sent-line index whose file line is at or after `fileLine` (sent lines are in file order). */
function firstSentAt(sourceLines: Uint32Array, fileLine: number): number {
  let lo = 0;
  let hi = sourceLines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((sourceLines[mid] as number) < fileLine) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** True when sent line `i` draws a feed or arc segment that is not uncertain. */
function cuts(segments: Pick<SegmentList, 'kinds' | 'lineToVertex'>, i: number): boolean {
  const { kinds, lineToVertex } = segments;
  for (let v = lineToVertex[i] as number; v < (lineToVertex[i + 1] as number); v++) {
    const k = kinds[v] as number;
    if ((k & SEGMENT.UNCERTAIN) !== 0) continue;
    if (k === SEGMENT.FEED || k === SEGMENT.ARC) return true;
  }
  return false;
}

const range = (a: number, b: number): string => (a === b ? `Line ${String(a)}` : `Lines ${String(a)}–${String(b)}`);

/**
 * The carve worker's tools and the key's uncarved notes, for a file's tool changes, the tool table, and the T
 * number the user chose as already in the spindle (for the lines before the first tool change, and those the file
 * gives to T0), or null.
 */
export function carvePlan(changes: Pick<ToolChanges, 'lines' | 'tools'>, sourceLines: Uint32Array, segments: Pick<SegmentList, 'kinds' | 'lineToVertex'>, table: readonly ToolTableEntry[], spindleTool: number | null = null): CarvePlan {
  const first = spindleTool === null ? null : toolNumbered(spindleTool, table).shape;
  const starts: number[] = [0];
  const shapes: (ToolShape | null)[] = [first];
  const unnamed = { shape: first, reason: spindleTool === null ? NO_CHANGE_REASON : first === null ? notInTable(spindleTool) : null };
  const reasons: (string | null)[] = [unnamed.reason];
  for (let k = 0; k < changes.lines.length; k++) {
    const start = firstSentAt(sourceLines, changes.lines[k] as number);
    const t = changes.tools[k] as number;
    const { shape, reason } = t === UNNAMED_TOOL ? unnamed : changedTool(t, table);
    // A change on the first sent line (or two at one line) replaces the entry there.
    if (starts[starts.length - 1] === start) {
      shapes[shapes.length - 1] = shape;
      reasons[reasons.length - 1] = reason;
    } else {
      starts.push(start);
      shapes.push(shape);
      reasons.push(reason);
    }
  }
  const uncarved = uncarvedNotes(starts, reasons, sourceLines, segments);
  return { tools: { starts: Uint32Array.from(starts), shapes }, uncarved };
}

/** What a tool change carves with, or why nothing. */
function changedTool(t: number, table: readonly ToolTableEntry[]): { readonly shape: ToolShape | null; readonly reason: string | null } {
  if (t === NO_TOOL) return { shape: null, reason: NO_T_REASON };
  const { shape } = toolNumbered(t, table);
  return { shape, reason: shape === null ? notInTable(t) : null };
}

function uncarvedNotes(starts: readonly number[], reasons: readonly (string | null)[], sourceLines: Uint32Array, segments: Pick<SegmentList, 'kinds' | 'lineToVertex'>): readonly string[] {
  const lines = segments.lineToVertex.length - 1;
  const runs: string[] = [];
  for (let s = 0; s < starts.length; s++) {
    const reason = reasons[s];
    if (reason == null) continue;
    const end = Math.min(lines, starts[s + 1] ?? lines);
    // Only the first and last cut contribute to the note. Skip the interior of dense paths.
    let first = starts[s] as number;
    while (first < end && !cuts(segments, first)) first++;
    if (first >= end) continue;
    let last = end - 1;
    // The forward scan proved there is a cut at first, so this stops there at the latest.
    while (!cuts(segments, last)) last--;
    runs.push(`${range(sourceLines[first] as number, sourceLines[last] as number)} not carved: ${reason}`);
  }
  return runs.length <= MAX_UNCARVED_NOTES ? runs : [...runs.slice(0, MAX_UNCARVED_NOTES), `${String(runs.length - MAX_UNCARVED_NOTES)} more runs of lines not carved`];
}
