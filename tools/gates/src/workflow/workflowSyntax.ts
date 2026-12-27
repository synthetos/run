export interface Line {
  readonly no: number;
  readonly indent: number;
  /** The line without its indentation or a trailing comment (outside block scalars). */
  readonly text: string;
  /** True for the content lines of a `|` or `>` block scalar. */
  readonly inBlock: boolean;
  /** For block content: the key that opened the block (`run`, ...). */
  readonly blockKey: string | undefined;
}

export interface Job {
  readonly name: string;
  readonly line: number;
  readonly lines: readonly Line[];
}

function stripComment(text: string): string {
  // A `#` starts a comment when it begins the text or follows whitespace and
  // is not inside quotes. The workflows keep quoting simple, so a scan for
  // quote state is enough.
  let quote: string | undefined;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote !== undefined) {
      if (c === quote) quote = undefined;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(text[i - 1] ?? ''))) {
      return text.slice(0, i).trimEnd();
    }
  }
  return text.trimEnd();
}

export function readLines(source: string): Line[] {
  const out: Line[] = [];
  let block: { indent: number; key: string } | undefined;
  source.split('\n').forEach((raw, index) => {
    const no = index + 1;
    const indent = raw.length - raw.trimStart().length;
    if (block !== undefined) {
      if (raw.trim() === '' || indent > block.indent) {
        out.push({ no, indent, text: raw.trim(), inBlock: true, blockKey: block.key });
        return;
      }
      block = undefined;
    }
    const text = stripComment(raw.trim());
    out.push({ no, indent, text, inBlock: false, blockKey: undefined });
    const opener = /^(?:-\s+)?([A-Za-z0-9_-]+):\s*[|>][-+]?\d*$/.exec(text);
    if (opener?.[1] !== undefined) block = { indent: text.startsWith('-') ? indent + 2 : indent, key: opener[1] };
  });
  return out;
}

/** The jobs of a workflow: keys at indent 2 under the top-level `jobs:`. */
export function readJobs(lines: readonly Line[]): Job[] {
  const start = lines.findIndex((l) => !l.inBlock && l.indent === 0 && l.text === 'jobs:');
  if (start === -1) return [];
  const jobs: { name: string; line: number; lines: Line[] }[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.inBlock && line.indent === 0 && line.text !== '') break;
    const key = !line.inBlock && line.indent === 2 ? /^([A-Za-z_][A-Za-z0-9_-]*):$/.exec(line.text) : null;
    if (key?.[1] !== undefined) jobs.push({ name: key[1], line: line.no, lines: [] });
    else jobs.at(-1)?.lines.push(line);
  }
  return jobs;
}

/** The value of `key:` at the job's top level (indent 4), single-line form only. */
export function jobScalar(job: Job, key: string): { value: string; line: number } | undefined {
  for (const line of job.lines) {
    if (line.inBlock || line.indent !== 4) continue;
    const m = new RegExp(`^${key}:\\s*(.*)$`).exec(line.text);
    if (m) return { value: (m[1] ?? '').trim(), line: line.no };
  }
  return undefined;
}

/** The nested block under a job-level `key:` (lines indented deeper than 4). */
export function jobBlock(job: Job, key: string): Line[] {
  const index = job.lines.findIndex((l) => !l.inBlock && l.indent === 4 && new RegExp(`^${key}:`).test(l.text));
  if (index === -1) return [];
  const out: Line[] = [];
  for (const line of job.lines.slice(index + 1)) {
    if (!line.inBlock && line.text !== '' && line.indent <= 4) break;
    out.push(line);
  }
  return out;
}

export function listValue(job: Job, key: string): string[] {
  const scalar = jobScalar(job, key);
  if (scalar === undefined) return [];
  const flow = /^\[(.*)\]$/.exec(scalar.value);
  if (flow) return (flow[1] ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  if (scalar.value !== '') return [scalar.value];
  return jobBlock(job, key)
    .map((l) => /^-\s+(.+)$/.exec(l.text)?.[1]?.trim())
    .filter((s): s is string => s !== undefined);
}

/** One `context.path == 'literal'` term of a deploy job's `if:`. */
export interface EqualityTerm {
  readonly path: string;
  readonly value: string;
}

/**
 * Parses a deploy job's `if:` as a pure conjunction of equalities
 * (`a.b == 'x' && c.d == 'y'`). Anything else (`||`, `!`, functions,
 * comparisons other than `==`) returns undefined, and the policy rejects it:
 * a deploy condition must be simple enough to evaluate by reading it.
 */
export function parseConjunction(condition: string): EqualityTerm[] | undefined {
  const expr = condition.replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '').trim();
  if (expr === '') return undefined;
  const terms: EqualityTerm[] = [];
  for (const part of expr.split('&&')) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*==\s*'([^']*)'\s*$/.exec(part);
    if (m?.[1] === undefined || m[2] === undefined) return undefined;
    terms.push({ path: m[1], value: m[2] });
  }
  return terms;
}

/** Evaluates a parsed conjunction against a flat context (`github.event_name` -> value). */
export function evaluateConjunction(terms: readonly EqualityTerm[], context: Readonly<Record<string, string>>): boolean {
  return terms.every((t) => context[t.path] === t.value);
}

/** The lines of the step that contains `line` (from its `- ` line to the next step at the same indent). */
export function stepOf(job: Job, line: Line): Line[] {
  const index = job.lines.indexOf(line);
  let start = index;
  while (start >= 0) {
    const l = job.lines[start] as Line;
    if (!l.inBlock && l.text.startsWith('- ')) break;
    start -= 1;
  }
  if (start < 0) return [];
  const indent = (job.lines[start] as Line).indent;
  const out: Line[] = [];
  for (const l of job.lines.slice(start)) {
    if (out.length > 0 && !l.inBlock && l.text !== '' && (l.indent < indent || (l.indent === indent && l.text.startsWith('- ')))) break;
    out.push(l);
  }
  return out;
}
