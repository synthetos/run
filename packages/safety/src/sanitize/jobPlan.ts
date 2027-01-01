import { complete } from './stages.ts';
/** SAFETY §4.7 steps 6–9. Keep one ordered candidate stream per job until numbering is stable. */
import type { Dialect, DialectJobGcode } from '@synthetos/protocol';
import { analyzeLine, JobModel, type LineAnalysis } from './analyze.ts';
import type { Segment } from './geometry.ts';
import { spacedCode, type AddFinding, type ParsedLine } from './jobInput.ts';
import { canonicalCode, lexLine, removeSteps, type Word } from './lex.ts';
import { FileZero } from './fileZero.ts';
import { Rezero } from './rezero.ts';
import type { LineExtent, LineMotion, LineOrigin, SanitizeOptions, SentLine, SplitRecord, ToolChange, Wcs } from './types.ts';
import { ZeroUses } from './usedZeros.ts';

/** A line on its way out, before numbering. */
interface Candidate {
  readonly sourceLine: number;
  readonly origin: LineOrigin;
  readonly body: string;
  readonly barrier: boolean;
  readonly programEnd: boolean;
  /** The line itself commands the spindle or coolant on. */
  readonly outputsOn: boolean;
  readonly motion: LineMotion | null;
  /** Lines split from one source line share a group, so a failure removes all of them. */
  readonly group: number;
  /** The line commands the spindle on (M3 or M4): a tool change after which the file restarts it (H74). */
  readonly startsSpindle?: boolean;
  /** The coordinate system whose Z zero the line moves by, or null. */
  readonly zSystem: Wcs | null;
  /** Phase 3: a manual tool-change stop (H74); what depends on later lines is filled in after the last one. */
  readonly toolChange?: Omit<ToolChange, 'restartsSpindle' | 'zSystems' | 'zSetBy'>;
}

export class JobPlan {
  readonly model: JobModel;
  readonly extents: LineExtent[] = [];
  readonly splits: SplitRecord[] = [];
  readonly zeros = new ZeroUses();
  readonly #candidates: Candidate[] = [];
  readonly #add: AddFinding;
  readonly #job: DialectJobGcode;
  readonly #options: SanitizeOptions;
  readonly rezero: Rezero;
  readonly #fileZero = new FileZero();
  #group = 0;

  constructor(dialect: Dialect, job: DialectJobGcode, options: SanitizeOptions, add: AddFinding) {
    this.model = new JobModel(dialect, job, options);
    this.rezero = new Rezero(options.rezero);
    this.#job = job;
    this.#options = options;
    this.#add = add;
  }

  *append({ lineNo, code, words, nWords }: ParsedLine): Generator<void, void> {
    const { model, extents } = this;
    const add = this.#add;
    const options = this.#options;
    const before = { spindle: model.spindle, speed: model.speed, mist: model.mist, flood: model.flood };
    this.rezero.enter(model, lineNo);
    this.#fileZero.enter(model);
    const analysis = yield* analyzeLine(model, words);
    for (const f of analysis.findings) {
      yield;
      add(lineNo, yield* spacedCode(f, code, words, { lineNo, name: this.#job.controllerName }));
    }
    if (!analysis.ok) return;
    this.#fileZero.follow(model, lineNo, words, analysis);
    this.rezero.follow(model, { line: lineNo, words, file: this.#fileZero }, analysis);
    if (analysis.extent !== null) extents.push({ line: lineNo, extent: analysis.extent });
    this.zeros.add(analysis.zeros.system, analysis.zeros.axes);

    const { removals, barrier } = this.#stops(lineNo, analysis);
    if (analysis.toolChange && options.c14 === true) {
      insertC14(this.#candidates, lineNo, ++this.#group, add);
      yield* applyToolStop(model, words);
    }
    // Phase 3 (H74): without C14 an M6 that passed is a manual tool-change stop (edge-next only; others block it).
    const toolChange = analysis.toolChange && options.c14 !== true ? { tool: model.tool, ...before } : undefined;
    const startsSpindle = yield* spindleStart(words);
    const { zSystem } = analysis;

    const group = ++this.#group;
    const candidates = this.#candidates;
    if (analysis.motion?.kind === 'split') {
      const { bodies, segments, seconds } = analysis.motion;
      this.splits.push({ line: lineNo, segments: bodies.length, seconds });
      add(lineNo, { severity: 'change', rule: 'split', message: `long move split into ${bodies.length} segments (about ${seconds.toFixed(1)} s modelled)` });
      function* expand(): Generator<void, void> {
        for (const [i, body] of bodies.entries()) {
          yield;
          const last = i === bodies.length - 1;
          const seg = segments[i] as Segment;
          candidates.push({
            sourceLine: lineNo,
            origin: 'split',
            body: last && removals.includes(analysis.optionalStop as Word) ? removeCode(body, 'M1') : body,
            barrier: last && barrier,
            programEnd: last && analysis.programEnd,
            outputsOn: i === 0 && analysis.outputsOn,
            motion: { plannerLength: seg.plannerLength, boundMm: seg.boundMm, seconds: seg.seconds },
            group,
            zSystem,
            ...(i === 0 && startsSpindle ? { startsSpindle } : {}),
            ...(i === 0 && toolChange !== undefined ? { toolChange } : {}),
          });
        }
      }
      return yield* expand();
    }
    const body = yield* removeSteps(code, nWords, removals);
    if (body === '') {
      add(lineNo, { severity: 'change', rule: 'dropped-empty', message: 'nothing left to send on this line' });
      return;
    }
    const motion =
      analysis.motion === null
        ? null
        : { plannerLength: analysis.motion.plannerLength, boundMm: analysis.motion.boundMm, seconds: analysis.motion.seconds };
    candidates.push({ sourceLine: lineNo, origin: 'file', body, barrier, programEnd: analysis.programEnd, outputsOn: analysis.outputsOn, motion, group, zSystem, ...(startsSpindle ? { startsSpindle } : {}), ...(toolChange === undefined ? {} : { toolChange }) });
  }

  #stops(lineNo: number, analysis: LineAnalysis) {
    const options = this.#options;
    const job = this.#job;
    const add = this.#add;
    const removals: Word[] = [];
    const m1 = analysis.optionalStop;
    const optionalStopOn = options.optionalStop === true;
    if (m1 !== null && !optionalStopOn && job.optionalStopOff === 'drop') {
      removals.push(m1);
      add(lineNo, { severity: 'change', rule: 'm1-dropped', message: 'M1 removed: optional stop is off' });
    }
    const barrier = analysis.programStop || (m1 !== null && optionalStopOn);
    return { removals, barrier };
  }

  // Step 8: program end.
  *checkProgramEnd(): Generator<void, boolean> {
    const candidates = this.#candidates;
    const job = this.#job;
    const add = this.#add;
    const lastIndex = candidates.length - 1;
    for (const [i, c] of candidates.entries()) {
      if (i % 64 === 0) yield;
      if (c.programEnd && i !== lastIndex) {
        const severity = job.midFileProgramEnd === 'block' ? 'block' : 'warn';
        add(c.sourceLine, {
          severity,
          rule: 'mid-file-program-end',
          message:
            severity === 'block'
              ? '' /* Shared H35 text is supplied by add. */
              : 'M2/M30 before the end of the file: the lines after it still run',
        });
      }
    }
    return lastIndex >= 0 && (candidates[lastIndex] as Candidate).programEnd;
  }

  // Step 8a: end state.
  checkEndState(finalEnd: boolean): void {
    const candidates = this.#candidates;
    const lastIndex = candidates.length - 1;
    const model = this.model;
    const add = this.#add;
    const options = this.#options;
    if (model.outputsOn()) {
      const end = describeEnd(model);
      const finalTurnsOn = finalEnd && (candidates[lastIndex] as Candidate).outputsOn;
      if (options.c22 === true && finalTurnsOn) {
        // M5 M9 before the final line would be undone by that line, and after it the program end would no longer be last.
        add((candidates[lastIndex] as Candidate).sourceLine, {
          severity: 'block',
          rule: 'end-state',
          message: `the last line turns the spindle or coolant on together with the program end, so the file ends with ${end}; move the M3/M4/M7/M8 off that line`,
        });
      } else if (options.c22 === true) {
        const at = finalEnd ? lastIndex : candidates.length;
        const source = candidates[lastIndex]?.sourceLine ?? 0;
        const group = ++this.#group;
        candidates.splice(at, 0, inserted(source, 'c22', 'M5', group), inserted(source, 'c22', 'M9', group));
        add(source, { severity: 'change', rule: 'c22-inserted', message: `M5 and M9 added (C22): the file ended with ${end}` });
        model.spindle = 'off';
        model.mist = false;
        model.flood = false;
      } else {
        add(candidates[lastIndex]?.sourceLine ?? 0, { severity: 'block', rule: 'end-state', message: `the file ends with ${end}; accept C22 to add M5 and M9` });
      }
    }
  }

  // Step 9: number, then refuse any line over the limit (numbering can shift, so repeat until stable).
  *numberLines(finalEnd: boolean, max: number): Generator<void, SentLine[]> {
    const candidates = this.#candidates;
    const add = this.#add;
    let cursor = 0;
    while (cursor < candidates.length) {
      if (cursor % 64 === 0) yield;
      const c = candidates[cursor] as Candidate;
      if (`N${cursor + 1} ${c.body}`.length <= max) {
        cursor++;
        continue;
      }
      if (c.origin === 'split') {
        add(c.sourceLine, { severity: 'block', rule: 'split-impossible', message: `a sub-segment of this move would be longer than ${max} bytes` });
      } else {
        add(c.sourceLine, { severity: 'block', rule: 'too-long', message: `longer than ${max} bytes with its line number: ${this.#job.controllerName} would reject or truncate it` });
      }
      let kept = 0;
      for (const item of candidates) {
        yield;
        if (item.group !== c.group) candidates[kept++] = item;
      }
      candidates.length = kept;
      cursor = 0;
    }

    const holdbackIndex = finalEnd && (candidates[candidates.length - 1]?.programEnd ?? false) ? candidates.length - 1 : -1;
    // Numbering is stable. Allocate once so growing the array cannot stall a slice.
    const sent = new Array<SentLine>(candidates.length);
    for (const [i, c] of candidates.entries()) {
      if (i % 64 === 0) yield;
      const zSetBy = this.#fileZero.found.get(c.sourceLine);
      sent[i] = {
        n: i + 1,
        text: `N${i + 1} ${c.body}`,
        body: c.body,
        sourceLine: c.sourceLine,
        origin: c.origin,
        barrier: c.barrier,
        holdback: i === holdbackIndex,
        motion: c.motion,
        ...(c.toolChange === undefined ? {} : { toolChange: { ...c.toolChange, restartsSpindle: yield* restartsSpindle(candidates, i), ...(yield* zSystemsAfter(candidates, i)), ...(zSetBy === undefined ? {} : { zSetBy }) } }),
      };
    }
    return sent;
  }
}

function* spindleStart(words: readonly Word[]): Generator<void, boolean> {
  let i = 0;
  for (const w of words) {
    if (++i % 256 === 0) yield;
    if (w.letter === 'M' && (canonicalCode(w) === 'M3' || canonicalCode(w) === 'M4')) return true;
  }
  return false;
}

function* applyToolStop(model: JobModel, words: readonly Word[]): Generator<void, void> {
  // The M5 and M9 before the tool change turn the outputs off on the machine before this line runs, so the
  // model follows them, except for what this line itself switches (an M3/M4/M7/M8 on the M6 line turns on again
  // after the stop). Without this the end-state check still saw the file's own M3 on and added a second M5 M9
  // after the M0, and sanitising that output again inserted the C14 block once more (T-S1 counterexample
  // `M3 ()\nM6 M2`, 2026-11-03).
  const seen = new Set<string | undefined>();
  let i = 0;
  for (const w of words) {
    if (++i % 256 === 0) yield;
    if (w.letter === 'M') seen.add(canonicalCode(w));
  }
  const codes = [...seen];
  if (!codes.some((c) => c === 'M3' || c === 'M4' || c === 'M5')) model.spindle = 'off';
  if (!codes.some((c) => c === 'M7' || c === 'M8' || c === 'M9')) {
    model.mist = false;
    model.flood = false;
  }
}

/** H74: does the file turn the spindle on at or after the tool change at `index`, before its next move? */
function* restartsSpindle(candidates: readonly Candidate[], index: number): Generator<void, boolean> {
  for (let j = index; j < candidates.length; j++) {
    yield;
    const c = candidates[j] as Candidate;
    if (c.startsSpindle === true) return true;
    if (c.motion !== null) return false;
  }
  return false;
}

/** H74: the coordinate systems whose Z zero counts from the tool change at `index` up to the next one. */
function* zSystemsAfter(candidates: readonly Candidate[], index: number): Generator<void, Pick<ToolChange, 'zSystems'>> {
  const found = new Set<Wcs>();
  for (let j = index; j < candidates.length; j++) {
    if (j % 64 === 0) yield;
    const c = candidates[j] as Candidate;
    if (j > index && c.toolChange !== undefined) break;
    if (c.zSystem !== null) found.add(c.zSystem);
  }
  return found.size === 0 ? {} : { zSystems: [...found] };
}

function inserted(sourceLine: number, origin: LineOrigin, body: 'M5' | 'M9' | 'M0', group: number): Candidate {
  return { sourceLine, origin, body, barrier: body === 'M0', programEnd: false, outputsOn: false, motion: null, group, zSystem: null };
}

/** C14: `M5`, `M9`, `M0` before a tool change, the M0 a barrier, unless the three lines before it are exactly that. */
function insertC14(candidates: Candidate[], lineNo: number, group: number, add: AddFinding): void {
  const tail = candidates.slice(-3).map((c) => c.body);
  if (tail.length === 3 && tail[0] === 'M5' && tail[1] === 'M9' && tail[2] === 'M0') return;
  candidates.push(inserted(lineNo, 'c14', 'M5', group), inserted(lineNo, 'c14', 'M9', group), inserted(lineNo, 'c14', 'M0', group));
  add(lineNo, { severity: 'change', rule: 'c14-inserted', message: 'M5, M9 and M0 added before the tool change (C14); the job waits at M0' });
}

function removeCode(body: string, code: string): string {
  return body
    .split(' ')
    .filter((part) => part !== code)
    .join(' ');
}

function describeEnd(model: JobModel): string {
  const on: string[] = [];
  if (model.spindle !== 'off') on.push(`the spindle on (${model.spindle === 'cw' ? 'M3' : 'M4'})`);
  if (model.mist) on.push('mist coolant on (M7)');
  if (model.flood) on.push('flood coolant on (M8)');
  return on.join(' and ');
}

/** C32 for a sanitised, comment-free block. Undefined means no start, null a start without an S word. */
export function spindleStartSpeed(body: string): number | null | undefined {
  if (!/m/i.test(body)) return undefined;
  const parsed = lexLine(body);
  if (parsed.kind !== 'ok' || !complete(spindleStart(parsed.words))) return undefined;
  return parsed.words.find(w => w.letter === 'S')?.value ?? null;
}
