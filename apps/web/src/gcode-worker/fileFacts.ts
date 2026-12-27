export interface FileFacts {
  readonly toolChanges: readonly { readonly line: number; readonly tool: number | null }[];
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
    if (s !== null) spindle.add(Number(s[1]));
    if (/M0*6(?!\d)/.test(code)) toolChanges.push({ line: i + 1, tool: lastT });
  });
  return { toolChanges, tools: [...tools].sort((a, b) => a - b), spindle: [...spindle].sort((a, b) => a - b), operations };
}
