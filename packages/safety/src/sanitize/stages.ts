/** Drive exactly the same checkpoints for synchronous callers. */
export function complete<T>(steps: Generator<void, T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Return each physical line, yielding a checkpoint during very long scans.
 * A paired CR/LF or LF/CR is one terminator. Empty iterable chunks count. */
export function* physicalLines(input: string | Iterable<string>): Generator<string | undefined> {
  const single = typeof input === 'string';
  for (const chunk of single ? [input] : input) {
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      if (i - start > 0 && (i - start) % 4096 === 0) yield undefined;
      const c = chunk[i];
      if (c !== '\n' && c !== '\r') continue;
      yield chunk.slice(start, i);
      if (chunk[i + 1] === (c === '\n' ? '\r' : '\n')) i++;
      start = i + 1;
    }
    if (start < chunk.length || (!single && chunk.length === 0)) yield chunk.slice(start);
  }
}
