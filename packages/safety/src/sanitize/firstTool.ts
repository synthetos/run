/**
 * The job's first tool change, when the person can confirm at Start that its bit is already in the spindle (H74, C42).
 * Only then may the streamer send that M6 line without stopping, so everything not certain here means "Run stops".
 */
import { canonicalCode, lexLine } from './lex.ts';
import type { ReportEntry, SentLine } from './types.ts';

export interface FirstTool {
  /** Index of the M6 line among the sent lines. */
  readonly index: number;
  /** The tool number written on that line. */
  readonly tool: number;
}

const OUTPUTS_ON: ReadonlySet<string | undefined> = new Set(['M3', 'M4', 'M7', 'M8']);

/**
 * The first M6, when it names its tool on its own line and no line up to and including it moves the machine, turns the
 * spindle or coolant on, or stops the program. Null otherwise. It looks no further than the first line that fails.
 */
export function* firstToolSteps(lines: readonly SentLine[]): Generator<void, FirstTool | null> {
  for (const [index, line] of lines.entries()) {
    if (index % 64 === 63) yield;
    if (line.motion !== null || line.barrier) return null;
    const lexed = lexLine(line.body);
    if (lexed.kind !== 'ok' || lexed.words.some((w) => w.letter === 'M' && OUTPUTS_ON.has(canonicalCode(w)))) return null;
    if (line.toolChange === undefined) continue;
    const tool = lexed.words.find((w) => w.letter === 'T')?.value ?? 0;
    return tool > 0 ? { index, tool } : null;
  }
  return null;
}

/** The report's note at that change says that Start can confirm its bit. Every other tool change keeps its own words. */
export function* noteFirstTool(entries: ReportEntry[], lines: readonly SentLine[]): Generator<void, void> {
  const first = yield* firstToolSteps(lines);
  if (first === null) return;
  // Each stop has its note (analyze/toolWords.ts), also a blocked one that is not sent: this change's is on its own line.
  const source = (lines[first.index] as SentLine).sourceLine;
  const at = entries.findIndex((e) => e.rule === 'tool-change-stop' && e.line === source);
  entries[at] = { ...(entries[at] as ReportEntry), message: `Tool change (T${first.tool}): Run stops here, unless you confirm this bit at Start.` };
}
