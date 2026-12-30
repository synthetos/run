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
  const lines = text.split('\n', 400_000);
  const toolChanges: { line: number; tool: number | null }[] = [];
  const tools = new Set<number>();
  const spindle = new Set<number>();
  const operations: { line: number; name: string }[] = [];
  const events: ToolEvent[] = [];
  let lastT: number | null = null;
  lines.forEach((raw, i) => {
    const comment = /^\s*\((\d{1,3})\s+([^()-]+?)\s*(?:-[^)]*)?\)\s*$/.exec(raw);
    if (comment !== null) operations.push({ line: i + 1, name: (comment[2] as string).trim() });
    const code = raw.replace(/\([^)]*\)/g, '').replace(/;.*/, '').toUpperCase();
    const t = /T\s*(\d+)/.exec(code);
    if (t !== null) {
      lastT = Number(t[1]);
      tools.add(lastT);
    }
    const s = /S\s*(\d+(?:\.\d+)?)/.exec(code);
    const rpm = s === null ? null : Number(s[1]);
    if (rpm !== null) spindle.add(rpm);
    const change = /M0*6(?!\d)/.test(code);
    if (t || change || s) events.push({ tool: lastT, change, rpm });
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
