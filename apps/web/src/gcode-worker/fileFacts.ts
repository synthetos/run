import { parseLine } from '@synthetos/gcode';
export interface FileFacts {
  readonly toolChanges: readonly { readonly line: number; readonly tool: number | null }[];
  readonly toolRuns: readonly { readonly tool: number | null; readonly speeds: readonly number[] }[];
  readonly tools: readonly number[];
  readonly spindle: readonly number[];
  readonly operations: readonly { readonly line: number; readonly name: string }[];
}

/**
 * Facts from the file text for the job card: M6 lines with their T word (the same line or the
 * last T before it), the S words, and `(NN name …)` operation comments. Read only; bounded to the first
 * 400 000 lines.
 */
export function fileFacts(bytes: Uint8Array): FileFacts {
  const text = new TextDecoder().decode(bytes.length > 16_000_000 ? bytes.subarray(0, 16_000_000) : bytes);
  const lines = text.split(/\r\n|\n\r|[\r\n]/, 400_000);
  const toolChanges: { line: number; tool: number | null }[] = [];
  const tools = new Set<number>();
  const spindle = new Set<number>();
  const operations: { line: number; name: string }[] = [];
  const events: ToolEvent[] = [];
  let lastT: number | null = null;
  lines.forEach((raw, i) => {
    const comment = /^\s*\((\d{1,3})\s+([^()-]+?)\s*(?:-[^)]*)?\)\s*$/.exec(raw);
    if (comment !== null) operations.push({ line: i + 1, name: (comment[2] as string).trim() });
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
  });
  return { toolChanges, toolRuns: groupSpeeds(events, toolChanges.length > 0), tools: [...tools].sort((a, b) => a - b), spindle: [...spindle].sort((a, b) => a - b), operations };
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
