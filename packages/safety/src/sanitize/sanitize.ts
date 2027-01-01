/**
 * `sanitizeJob`: the job sanitiser (ROADMAP P0-10, SAFETY §4.7, T-S1, T-S2,
 * T-S64, T-S76).
 *
 * Steps, in the order SAFETY §4.7 gives them:
 *  1. line endings → LF; no CR and no blank line is ever sent;
 *  2. comments: the TinyG reject rule (text after a comment, a leading
 *     comment before code, an unclosed `(`), trailing comments stripped;
 *  3. trim;  4. drop empty and `%`-only lines;  5. strip user N words;
 *  6. reject (block the job) on the universal and per-dialect rules;
 *  6a. split long moves so no line exceeds the queued-motion ceiling;
 *  7. mark barriers (M0, M60, the C14 M0, M1 with optional stop on);
 *     M1 with optional stop off is dropped (TG) or sent (EN), as data says;
 *  8. hold back the final M2/M30; a mid-file one blocks (EN) or warns (TG);
 *  8a. end state: outputs still on at the end block the job unless C22,
 *     which adds `M5` and `M9` (before a final M2/M30 where program end is
 *     not known to stop them);
 *  9. prefix `N<k>`, and reject any line then longer than the dialect limit.
 *
 * Pure and deterministic: the same input, dialect and options always give
 * the same result, and sanitising the output again changes nothing.
 */
import type { Dialect } from '@synthetos/protocol';
import type { Finding } from './analyze.ts';
import { blockFindingText } from './blockText.ts';
import { noteFirstTool } from './firstTool.ts';
import { parseJobLine } from './jobInput.ts';
import { JobPlan } from './jobPlan.ts';
import { complete, physicalLines } from './stages.ts';
import type { MotionModel, ReportEntry, SanitizeOptions, SanitizeResult } from './types.ts';

/** SAFETY §4.3: the queued-motion ceiling's default and range, and the default `k`. */
export const CEILING_SECONDS = Object.freeze({ default: 5, min: 2, max: 20 });
export const DEFAULT_K = 0.5;

function checkOptions(options: SanitizeOptions): void {
  const { ceilingSeconds, k, maxVelocity, feedrateMax, rotary, linear } = options.motion;
  if (!(ceilingSeconds >= CEILING_SECONDS.min && ceilingSeconds <= CEILING_SECONDS.max)) {
    throw new RangeError(`ceilingSeconds must be from ${CEILING_SECONDS.min} to ${CEILING_SECONDS.max} (SAFETY §4.3)`);
  }
  if (!(k > 0 && k <= 1)) throw new RangeError('k must be in (0, 1] (SAFETY §4.3)');
  for (const [name, table] of [['maxVelocity', maxVelocity], ['feedrateMax', feedrateMax]] as const) {
    if (typeof table !== 'object' || table === null) throw new RangeError(`${name} must be given (SAFETY §4.3)`);
    for (const [axis, v] of Object.entries(table)) {
      if (!(typeof v === 'number' && v > 0 && Number.isFinite(v))) throw new RangeError(`${name}.${axis} must be a positive number`);
    }
  }
  checkRotary(rotary);
  checkLinear(linear);
}

function checkRotary(rotary: MotionModel['rotary']): void {
  if (typeof rotary !== 'object' || rotary === null) throw new RangeError('rotary axis modes must be given (an empty object when none are known)');
  for (const [axis, cfg] of Object.entries(rotary)) {
    if (!['A', 'B', 'C'].includes(axis)) throw new RangeError(`rotary.${axis} is not a rotary axis`);
    if (!(typeof cfg === 'object' && cfg !== null && [0, 1, 2, 3].includes(cfg.mode))) throw new RangeError(`rotary.${axis}.mode must be 0, 1, 2 or 3`);
    const r = cfg.radiusMm;
    if (r !== undefined && !(typeof r === 'number' && r > 0 && Number.isFinite(r))) throw new RangeError(`rotary.${axis}.radiusMm must be a positive number`);
  }
}

function checkLinear(linear: MotionModel['linear']): void {
  if (typeof linear !== 'object' || linear === null) throw new RangeError('linear axis modes must be given (an empty object when none are known)');
  for (const [axis, mode] of Object.entries(linear)) {
    if (!['X', 'Y', 'Z'].includes(axis)) throw new RangeError(`linear.${axis} is not a linear axis`);
    if (![0, 1, 2, 3].includes(mode as number)) throw new RangeError(`linear.${axis} must be 0, 1, 2 or 3`);
  }
}

/**
 * Sanitises a job for a dialect. `lines` is the file as one string, or its
 * lines. A result with `report.blocked` must never be armed or streamed;
 * its `lines` are still returned so the preview can show what was kept.
 */
export function sanitizeJob(lines: string | Iterable<string>, dialect: Dialect, options: SanitizeOptions): SanitizeResult {
  return complete(sanitizeSteps(lines, dialect, options));
}

export function* sanitizeSteps(lines: string | Iterable<string>, dialect: Dialect, options: SanitizeOptions): Generator<void, SanitizeResult> {
  checkOptions(options);
  let blocked = false;
  const entries: ReportEntry[] = [];
  const add = (line: number, f: Finding): void => {
    if (f.severity === 'block') blocked = true;
    entries.push({ line, severity: f.severity, rule: f.rule, message: f.severity === 'block' ? blockFindingText(f.rule, f.message, line, dialect.gcode.blocked) : f.message });
  };
  const job = dialect.gcode.job;
  if (job === null) {
    add(0, { severity: 'block', rule: 'read-only-dialect', message: `${dialect.label} is read-only in this version: no job is ever sent to it` });
    return {
      lines: [],
      extents: [],
      zeros: [],
      report: { dialect: dialect.id, blocked: true, entries, splits: [], longestMoveSeconds: 0, endState: { spindle: 'off', mist: false, flood: false } },
    };
  }

  const commentRule = dialect.gcode.blocked.find((r) => r.kind === 'textAfterComment');
  const plan = new JobPlan(dialect, job, options, add);
  let lineNo = 0;
  for (const raw of physicalLines(lines)) {
    yield;
    if (raw === undefined) continue;
    const line = yield* parseJobLine(raw, ++lineNo, { commentRule, name: job.controllerName }, add);
    if (line !== undefined) yield* plan.append(line);
  }

  const finalEnd = yield* plan.checkProgramEnd();
  plan.checkEndState(finalEnd);
  const sent = yield* plan.numberLines(finalEnd, dialect.limits.maxLineBytes);
  yield* noteFirstTool(entries, sent);
  const { extents, splits, model, rezero: { lost } } = plan;
  let longestMoveSeconds = 0;
  let scanned = 0;
  for (const l of sent) {
    if (++scanned % 64 === 0) yield;
    longestMoveSeconds = Math.max(longestMoveSeconds, l.motion?.seconds ?? 0);
  }
  return {
    lines: sent,
    extents,
    zeros: plan.zeros.all,
    ...(lost === null ? {} : { zeroLost: lost }),
    report: {
      dialect: dialect.id,
      blocked,
      entries,
      splits,
      longestMoveSeconds,
      endState: { spindle: model.spindle, mist: model.mist, flood: model.flood },
    },
  };
}
