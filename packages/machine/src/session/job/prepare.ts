import { firstToolSteps, sanitizeSteps, spindleStartSpeed, type SanitizeResult, type SentLine } from '@synthetos/safety';
import { withTravel } from '../jobTravel.ts';
import { travelSteps } from '../travelCheck.ts';
import type { JobReportSummary, SessionState } from '../types.ts';
import { markLowerZero } from '../zeroTooHigh.ts';
import { liveStart, liveMotion, optionalStopOn } from './model.ts';
import { dialect, job } from './shared.ts';

function freezeDeep<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) freezeDeep((value as Record<string, unknown>)[key]);
  return Object.freeze(value);
}

function* summary(result: SanitizeResult, k: number): Generator<void, JobReportSummary> {
  const counts = { block: 0, warn: 0, change: 0, info: 0 };
  const blocks: JobReportSummary['blocks'][number][] = [];
  for (const e of result.report.entries) {
    yield;
    counts[e.severity]++;
    if (e.severity === 'block' && blocks.length < 8) blocks.push({
      line: e.line, message: e.message, ...(e.rule === 'inhibited-axis' ? { rule: 'inhibited-axis' } : {}),
    });
  }
  const speeds = new Set<number>();
  const toolChanges: number[] = [];
  let seconds = 0;
  let startsSpindle = false;
  let scanned = 0;
  for (const l of result.lines) {
    if (++scanned % 64 === 0) yield;
    if (l.toolChange !== undefined) toolChanges.push(l.sourceLine);
    seconds += l.motion?.seconds ?? 0;
    const speed = spindleStartSpeed(l.body);
    if (speed === undefined) continue;
    startsSpindle = true;
    if (speed !== null && speeds.size < 8) speeds.add(speed);
  }
  const firstTool = yield* firstToolSteps(result.lines);
  return {
    ...(firstTool === null ? {} : { firstTool: Object.freeze(firstTool) }),
    blocked: result.report.blocked, counts, blocks, splits: result.report.splits.length,
    longestMoveSeconds: result.report.longestMoveSeconds, endState: result.report.endState,
    toolChanges: Object.freeze(toolChanges), startsSpindle, speeds: [...speeds], seconds: seconds * k, zeros: result.zeros,
  };
}

/** Private until every check has finished. Freeze each line before freezing the arrays. */
export function* prepare(s: SessionState) {
  const { source: { text, c22 }, previousEnd, axisReadings } = job(s);
  // End-of-job reads refresh unit and offsets, but not the axis groups.
  // Replay only the rates and limits from the last complete prep pass.
  // Position, offsets, modal state and switch-homing evidence stay live.
  const axes = previousEnd ? { ...s, values: axisReadings ?? {} } : s;
  const motion = liveMotion(axes);
  const result = yield* sanitizeSteps(text, dialect(s), { motion, start: liveStart(s), c22, optionalStop: optionalStopOn(s) });
  const facts = yield* summary(result, motion.k);
  const travel = yield* travelSteps(s, result.extents, 1, axes);
  const report = withTravel(facts, yield* markLowerZero(s, result, travel, axes));
  const lines = result.lines;
  const secondsFrom = new Array<number>(lines.length + 1);
  secondsFrom[lines.length] = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (i % 64 === 0) yield;
    const line = freezeDeep(lines[i] as SentLine);
    secondsFrom[i] = (secondsFrom[i + 1] as number) + (line.motion?.seconds ?? 0);
  }
  return { result, plan: { lines: Object.freeze(lines), secondsFrom: Object.freeze(secondsFrom), report } };
}
