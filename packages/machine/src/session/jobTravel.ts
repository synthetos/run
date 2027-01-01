/**
 * The travel check in the job flow (OD-24; SAFETY H3, H74): folded into the check's summary at load and at Start, the
 * confirmation it needs (C40) checked at Start, and the re-check on Resume after a Z re-zero at a tool change.
 *
 * Pure functions; the job layer (job.ts) calls them.
 */
import { findingReason, type SanitizeResult, type ZeroLost } from '@synthetos/safety';
import { keepBlock, type Block } from './job/summaryBlocks.ts';
import { WORD } from './fileModes.ts';
import { setByFile, systemNumber } from './toolZero.ts';
import type { ZeroedChange } from './toolZeroTypes.ts';
import { checkTravel, travelSteps, type TravelCheck } from './travelCheck.ts';
import type { JobReportSummary, JobState, SessionState } from './types.ts';

/** The summary with the travel check in it: a block finding when a move leaves the travel with the position known. */
export function withTravel(report: JobReportSummary, travel: TravelCheck): JobReportSummary {
  if (travel.block === null) return { ...report, travel };
  // A block is always a move past travel, which names its line.
  const block = { rule: travel.block.kind, line: travel.block.line as number, message: travel.block.text.replace(/^line \d+: /, '') };
  const blocks: Block[] = [block];
  for (const entry of report.blocks) keepBlock(blocks, entry);
  return { ...report, travel, blocked: true, counts: { ...report.counts, block: report.counts.block + 1 }, blocks };
}

/** The travel check of a sanitised file against the board as read now. */
export function travelOf(s: SessionState, result: SanitizeResult, fromLine = 1): TravelCheck {
  return checkTravel(s, result.extents, fromLine);
}

/** Why Start may not go on for the travel check: C40 not confirmed when the check asks for it, else null. */
/**
 * Why Start may not go on for the travel check, or null: C40 is asked and the page did not confirm exactly that
 * finding (review S3: the tick names the finding it was given for; a finding that changed needs a new tick).
 */
export function travelStartRefusal(report: JobReportSummary | null, confirmed: string | null | undefined): string | null {
  const c = report?.travel?.confirm ?? null;
  if (c === null || confirmed === c.text) return null;
  return `The job could not be checked against the machine's travel: ${c.text}.`;
}

type Values = SessionState['values'];

function zOf(values: Values, token: string): number | null {
  const v = values[token];
  if (v === undefined || v.status !== 0 || typeof v.value !== 'object' || v.value === null || Array.isArray(v.value)) return null;
  const z = (v.value as Record<string, unknown>)['z'];
  return typeof z === 'number' && Number.isFinite(z) ? z : null;
}

/**
 * The first file line before the tool change that sets `system`'s offset (G10 L2 or L20 with P of that system, or
 * P0 while it is the active one), or null (re-review 2026-11-09, M1). The sanitiser refuses P0 before a job runs; it
 * is still read here as the active system, tracked through G54..G59.
 */
function* fileWritesOffset(j: JobState, system: number, startCoor: unknown): Generator<void, number | null> {
  const tc = j.toolChange as NonNullable<JobState['toolChange']>;
  let active = startCoor;
  for (let i = 0; i < tc.index; i++) {
    yield;
    const line = j.lines[i]!;
    let g10 = false;
    let l: number | null = null;
    let p: number | null = null;
    for (const m of line.body.matchAll(WORD)) {
      const letter = (m[1] as string).toUpperCase();
      const v = Number(m[2]);
      if (letter === 'G' && v >= 54 && v <= 59 && Number.isInteger(v)) active = v - 53;
      if (letter === 'G' && v === 10) g10 = true;
      if (letter === 'L') l = v;
      if (letter === 'P') p = v;
    }
    if (g10 && (l === 2 || l === 20) && (p === system || (p === 0 && active === system))) return line.sourceLine;
  }
  return null;
}

const cannot = (why: string): { readonly refusal: string } => ({ refusal: `The work offsets changed at the tool change and the rest of the job cannot be checked again: ${why}.` });

/** The file moves the zero of `system` itself, after the change and before the next cut. */
function zeroMoved({ line, by }: ZeroLost, system: number): { readonly refusal: string } {
  const what = { shift: 'changes the G92 offset', tool: 'changes the tool length', offset: `sets the G${53 + system} offset` }[by];
  return cannot(`line ${line} of the file ${what} after the tool change`);
}

/** Why the offsets `tokens` cannot be used as read back after the change, or null. */
function notReadBack(s: SessionState, tokens: readonly string[], since: number): string | null {
  for (const token of tokens) {
    const now = s.values[token];
    if (now === undefined || now.at <= since) return `the ${token.toUpperCase()} offset was not read again after the change`;
    if (zOf(s.values, token) === null) return `the ${token.toUpperCase()} Z offset was not read`;
  }
  return null;
}

/**
 * What to check the rest of the job with after a Z re-zero at a tool change (independent review 2026-11-08, M1): every
 * value as read at Start for the lines before the change, and from the change on the offset of the system re-zeroed
 * there (toolZero.ts) and the G92 shift as read back after it. The reason when that cannot be done exactly.
 */
function* replayValues(s: SessionState, j: JobState, system: number): Generator<void, { readonly values: Values; readonly change: ZeroedChange } | { readonly refusal: string }> {
  const start = j.startValues;
  const tc = j.toolChange as NonNullable<JobState['toolChange']>;
  if (start === undefined) return cannot('the active coordinate system is not known');
  const token = `g${53 + system}`;
  const unread = notReadBack(s, [token, 'g92'], tc.stoppedAt as number);
  if (unread !== null) return cannot(unread);
  if (zOf(start, token) === null) return cannot(`the ${token.toUpperCase()} Z offset was not read`);
  if (tc.units === undefined || tc.units !== start['unit']?.value) return cannot('the board is in other units than when the job was checked');
  const written = yield* fileWritesOffset(j, system, start['coor']?.value);
  if (written !== null) return cannot(`line ${written} of the file sets the ${token.toUpperCase()} offset before the tool change`);
  if (start['coor']?.value === system && zOf(start, 'ofs') === null) return cannot('the total offset was not read at Start');
  const { hom } = s.values;
  // Which axes are homed is a fact of now, not of Start (homedAxes.ts).
  return { values: { ...start, ...(hom === undefined ? {} : { hom }) }, change: zeroedChange(s, j, system) };
}

const changeLine = (j: JobState): number => (j.lines[j.toolChange!.index] as JobState['lines'][number]).sourceLine;

/** The zero at the change the job stands at. */
function zeroedChange(s: SessionState, j: JobState, system: number): ZeroedChange {
  const token = `g${53 + system}`;
  const { [token]: zeroed, g92 } = s.values;
  return { line: changeLine(j), system, offsets: { [token]: zeroed, g92 } as Values };
}

/** The zeros the job goes on with from the change it stands at: the last one of each system, with the one set there. */
export function zerosGoneOnWith(s: SessionState): readonly ZeroedChange[] {
  const j = s.job as JobState;
  const { zeroed } = j.toolChange as NonNullable<JobState['toolChange']>;
  const before = j.lastZeros ?? [];
  return zeroed === undefined ? before : [...before.filter(({ system }) => system !== zeroed), zeroedChange(s, j, zeroed)];
}

/** Why the zero at the change says nothing about the next cuts, or null. */
function zeroUnproven(tc: NonNullable<JobState['toolChange']>): { readonly refusal: string } | null {
  // Refused at the press already (toolZero.ts); a cut in a system the new tool was not zeroed in never goes out.
  const other = tc.zSystems?.find((code) => systemNumber(code) !== tc.zeroed);
  if (other !== undefined) return cannot(`the file uses ${other} after it`);
  if (tc.zSetBy !== undefined) return { refusal: setByFile(tc.zSetBy) };
  return tc.zeroRead === true ? null : { refusal: 'Position not verified. Set Z zero again or stop the job.' };
}

type Recheck = (state: SessionState, change: ZeroedChange) => Generator<void, SanitizeResult>;

/** Z was not zeroed at this change: does the last zero of each system still stand for the same height at the next cut by it? */
function* lastZerosHold(s: SessionState, j: JobState, recheck: Recheck): Generator<void, { readonly refusal: string | null; readonly note: null }> {
  for (const zero of j.lastZeros ?? []) {
    const { zeroLost } = yield* recheck({ ...s, values: j.startValues as Values }, { ...zero, resumed: changeLine(j) });
    if (zeroLost !== undefined) return { ...zeroMoved(zeroLost, zero.system), note: null };
  }
  return { refusal: null, note: null };
}

/**
 * Resume at a tool change after a Z re-zero there (H74), also one whose read-back never came: the lines from
 * the tool change on are checked again (replayValues). Refused when the check cannot run exactly, when it blocks a
 * line (M2), when the file moves the zero itself before a cut by it (G92, tool length, G10), when a limit or
 * position is not read, when a move leaves the travel with the position known, and when it leaves the travel with the
 * position not known but C40 was not confirmed at Start (S1). Otherwise allowed, a move past travel with C40 confirmed said in the job's events. Returns the refusal reason, the note to log, or neither.
 */
export function* resumeTravel(s: SessionState, j: JobState, recheck: Recheck): Generator<void, { readonly refusal: string | null; readonly note: string | null }> {
  const tc = j.toolChange as NonNullable<JobState['toolChange']>;
  if (tc.zeroed === undefined) return yield* lastZerosHold(s, j, recheck);
  const unproven = zeroUnproven(tc);
  if (unproven !== null) return { ...unproven, note: null };
  const replay = yield* replayValues(s, j, tc.zeroed);
  if ('refusal' in replay) return { refusal: replay.refusal, note: null };
  const state = { ...s, values: replay.values };
  const result = yield* recheck(state, replay.change);
  let index = 0;
  for (const blocked of result.report.entries) {
    if (++index % 64 === 0) yield;
    if (blocked.severity === 'block') return { refusal: `With the new Z zero the rest of the job cannot be checked again: line ${blocked.line}: ${findingReason(blocked.message)}.`, note: null };
  }
  if (result.zeroLost !== undefined) return { ...zeroMoved(result.zeroLost, tc.zeroed), note: null };
  const travel = yield* travelSteps(state, result.extents, replay.change.line);
  if (travel.block !== null) return { refusal: `With the new Z zero, ${travel.block.text}. Set Z zero again or stop the job.`, note: null };
  // Could not run (a limit or a position not read): refused, never guessed.
  if (travel.confirm !== null && travel.confirm.kind === 'unchecked') return { refusal: `With the new Z zero the rest of the job cannot be checked against the travel: ${travel.confirm.text}.`, note: null };
  if (travel.confirm !== null && j.travelConfirmed === undefined) return { refusal: `With the new Z zero, ${travel.confirm.text}. Travel wasn’t confirmed at Start. Set Z zero again or stop the job.`, note: null };
  return { refusal: null, note: travel.confirm === null ? null : `With the new Z zero, ${travel.confirm.text}. Travel was confirmed at Start.` };
}
