/**
 * The preview pipeline that runs inside `gcode.worker` (ROADMAP TB-03,
 * RUN_PLAN §7.6): file bytes -> the safety sanitiser -> the dialect-aware
 * interpreter -> a plain segment list, per-line verdicts and a summary.
 *
 * The preview draws exactly the interpretation of the sanitised lines: the
 * segment list is the analysis' own arrays (gcode `previewSegments`). Nothing
 * here can reach a machine; this module has no transport and sends nothing.
 */
import { DIALECTS, type Dialect, type DialectId } from '@synthetos/protocol';
import { sanitizeJob, type MotionModel, type StartState } from '@synthetos/safety';
import {
  indexFindings,
  interpretJob,
  previewSegments,
  sentSourceLines,
  toolChanges,
  type Box,
  type CutSystems,
  type EventTape,
  type Finding,
  type FindingIndex,
  type FindingSeverity,
  type JobStats,
  type PreviewSegments,
  type ProgramFrames,
  type ToolChanges,
} from '@synthetos/gcode';
import { analyzeProgram, type ProgramReport } from '@synthetos/advisor';
import { camName, operationHeadings } from './headings.ts';
import { fileTools, type FileTool } from './camTools.ts';
import { fileUnits, type FileUnits } from './fileUnits.ts';
import { scanCutBounds, type CutBounds } from './cutBounds.ts';
import { operationDepths, fileFacts, type FileFacts } from './fileFacts.ts';
import { bytesHash, latin1, lineSpans } from './lines.ts';
import { motionCoverage, type MotionCoverage } from './motionCoverage.ts';
import { unnamedChanges } from './unnamedTool.ts';

import { sizeError } from './fileSize.ts';
export { MAX_FILE_BYTES } from './fileSize.ts';
/** Above this many lines the drawing starts coarse, then refines without another analysis. */
export const LITE_THRESHOLD_LINES = 300_000;
/** File-level findings carried in the summary; per-line findings are fetched for the rows in view. */
export const MAX_SUMMARY_FINDINGS = 50;

/**
 * Findings that are routine and expected on almost every line of a CAM file, so the G-code list does
 * not show a row for each and the Job card sums them in one line: `n-word-stripped` (Run replaces the
 * file's N word with its own line number), `comment-stripped` (comments are not sent), `dropped-empty`
 * and `dropped-tape-marker` (nothing to send). Presentation only; the sanitiser still reports them and
 * they still count. Real changes (M1 removed, a move split, M5/M9 added) keep their rows.
 */
export const ROUTINE_RULES: ReadonlySet<string> = new Set(['n-word-stripped', 'comment-stripped', 'dropped-empty', 'dropped-tape-marker']);

const RANK_OF: Readonly<Record<FindingSeverity, number>> = { info: 1, change: 2, warn: 3, block: 4 };

/** The per-line verdicts without the routine findings, and how many routine findings there were, by rule. */
export function listVerdictsOf(findings: readonly Finding[], fileLines: number): { readonly verdicts: Uint8Array; readonly renumbered: number; readonly routineLines: number; readonly routine: Readonly<Record<string, number>> } {
  const verdicts = new Uint8Array(fileLines);
  const routine: Record<string, number> = {};
  const cleaned = new Uint8Array(fileLines);
  let routineLines = 0;
  for (const f of findings) {
    if (ROUTINE_RULES.has(f.rule)) {
      if (cleaned[f.line - 1] === 0) {
        cleaned[f.line - 1] = 1;
        routineLines++;
      }
      routine[f.rule] = (routine[f.rule] ?? 0) + 1;
      continue;
    }
    if (f.line < 1 || f.line > fileLines) continue;
    const r = RANK_OF[f.severity];
    if (r > (verdicts[f.line - 1] as number)) verdicts[f.line - 1] = r;
  }
  return { verdicts, routineLines, renumbered: routine['n-word-stripped'] ?? 0, routine };
}

/** Dialects the preview offers: the two TinyG dialects that accept jobs. */
export const PREVIEW_DIALECTS: readonly DialectId[] = ['tinyg-en', 'tinyg-440'];

const ZERO = Object.freeze({ X: 0, Y: 0, Z: 0, A: 0, B: 0, C: 0 });

/**
 * Offline, no board has been read: the preview assumes the machine at zero,
 * G54 with zero offsets, G21 G90 G17. The summary says so (`assumedStart`).
 */
export const OFFLINE_START: StartState = {
  units: 'G21',
  distance: 'G90',
  arcDistance: 'G91.1',
  plane: 'G17',
  motion: 'G0',
  wcs: 'G54',
  machine: ZERO,
  wcsOffsets: { G54: ZERO, G55: ZERO, G56: ZERO, G57: ZERO, G58: ZERO, G59: ZERO },
  g92: { offsets: ZERO, active: false },
  toolOffset: ZERO,
  g28: ZERO,
  g30: ZERO,
  defaults: { units: 'G21', distance: 'G90', plane: 'G17', wcs: 'G54' },
};

/**
 * Offline motion model: no board velocities are known, so moves are never
 * split and no time estimate is made. Sending always re-sanitises with the
 * live board's values (SAFETY §4.7).
 */
const FAST = Object.freeze({ X: 1e9, Y: 1e9, Z: 1e9, A: 1e9, B: 1e9, C: 1e9 });
export const OFFLINE_MOTION: MotionModel = {
  ceilingSeconds: 20,
  k: 1,
  maxVelocity: FAST,
  feedrateMax: FAST,
  rotary: { A: { mode: 1 }, B: { mode: 1 }, C: { mode: 1 } },
  linear: { X: 1, Y: 1, Z: 1 },
};

/** `auto`: coarse first on large files; `lite`: coarse; `full`: refine. Display only. */
export type PreviewMode = 'auto' | 'lite' | 'full';

export interface PreviewRequest {
  readonly firmwareBuild?: number;
  /** The connected board's `os`: M1 stops the job. */
  readonly optionalStop?: boolean;
  readonly dialect: DialectId;
  readonly mode: PreviewMode;
}

export interface PreviewSummary {
  readonly dialect: DialectId;
  readonly blocked: boolean;
  readonly counts: Readonly<Record<FindingSeverity, number>>;
  readonly fileLevel: readonly Finding[];
  /** All blocking findings, including rejected source lines; never truncated. */
  readonly blocks?: readonly Finding[];
  readonly warnings?: readonly Finding[];
  readonly bounds: Box | null;
  readonly stats: JobStats;
  /** Always true offline: the start state is assumed, not read from a board. */
  readonly assumedStart: true;
  /** The envelope is known only from a live board (`tn`/`tm`); offline it is null. */
  readonly envelope: null;
  /** Origin of the active WCS in machine coordinates (the triad). */
  readonly wcsOrigin: readonly [number, number, number];
}

export interface PreviewResult {
  readonly fileUnits?: FileUnits | undefined;
  /** Reuse the sanitiser's Latin-1 input. Its low bytes hash exactly like the source bytes. */
  readonly text: string;
  readonly hash: string;
  readonly facts: FileFacts;
  /** Legacy result flags stay false: detail never removes the parsed geometry. */
  readonly lite: boolean;
  /** Kept for consumers of older preview results; always false for new analyses. */
  readonly liteBySize: boolean;
  readonly fileLines: number;
  /** Full geometry, retained for drawing, carving and Play at every detail level. */
  readonly segments: (PreviewSegments & { readonly cut?: CutBounds | null }) | null;
  /**
   * Verdict per file line (gcode `VERDICT`), as the G-code list shows it: the routine findings
   * (`ROUTINE_RULES`, Run renumbering N words) are left out, so a line whose only finding is its
   * renumbering reads as clean. Presentation only: the sanitiser, its findings and `summary.counts`
   * are unchanged.
   */
  readonly verdicts: Uint8Array;
  /** Lines whose N word Run replaces with its own line number (one summary line, never a row each). */
  readonly renumbered: number;
  /** Routine findings by rule (`ROUTINE_RULES`): summed in one Job card line, never a row each. */
  readonly routine: Readonly<Record<string, number>>;
  readonly routineLines: number;
  /** File line of each sent line (the scrubber steps over sent lines). */
  readonly sourceLines: Uint32Array;
  /**
   * Where the program frame (the board's reported work position) meets the path frame, by file line
   * (gcode frames.ts): one entry per offset change. Independent of drawing detail.
   */
  readonly frameTable: ProgramFrames;
  readonly fileNotes: import('@synthetos/gcode').FileFacts;
  /** Which work systems the file cuts in (gcode cutSystems.ts): the zero Run compares and names (workspace/cutZero.ts). */
  readonly cutSystems: CutSystems;
  /** The tool changes by file line and the first cut (gcode `toolChanges`): which tool the 3D marker shows. Display only. */
  readonly tools: ToolChanges;
  /** The programmed feed per sent line, mm/min (NaN before any F): what Play preview times feeds by; retained at every detail level. Display only. */
  readonly feeds: Float32Array;
  /** The file, and [start, end) spans per line, for the virtualised list. */
  readonly bytes: Uint8Array;
  readonly spans: Uint32Array;
  readonly summary: PreviewSummary;
  /**
   * The motion part of the job analysis (docs/design/ANALYZE.md slice 1), from the interpreter's event tape: independent of
   * drawing detail. Part of this result, so it can never belong to another file.
   */
  readonly analysis: ProgramReport;
  readonly motionCoverage: MotionCoverage;
  /** The CAM program the file's header names (Analyze words its CAM tip for it), or null. */
  readonly cam: string | null;
  /** The tools the file's comments describe, by T number (camTools.ts): compared with the tool table. Display only. */
  readonly fileTools: readonly FileTool[];
}

export type PreviewProgress = { readonly phase: 'read'; readonly fraction: number } | { readonly phase: 'sanitise' | 'interpret' | 'pack' };

export class PreviewError extends Error {
  override readonly name = 'PreviewError';
}

export function previewDialect(id: DialectId): Dialect {
  const d = PREVIEW_DIALECTS.includes(id) ? DIALECTS.find((x) => x.id === id) : undefined;
  if (d === undefined) throw new PreviewError(`the preview does not offer the ${id} dialect`);
  return d;
}

/** Reads a blob in chunks into one buffer, reporting progress. */
export async function readBlob(blob: Blob, onProgress?: (p: PreviewProgress) => void): Promise<Uint8Array> {
  const error = sizeError(blob.size);
  if (error !== null) throw new PreviewError(error);
  const out = new Uint8Array(blob.size);
  const reader = blob.stream().getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > out.length) throw new PreviewError('the file grew while it was read');
    out.set(value, at);
    at += value.length;
    onProgress?.({ phase: 'read', fraction: out.length === 0 ? 1 : at / out.length });
  }
  return at === out.length ? out : out.slice(0, at);
}

export interface Analysed {
  readonly result: PreviewResult;
  readonly findings: FindingIndex;
  /** The interpreter's event tape: kept in the worker for the planner time model (docs/design/ANALYZE.md slice 2). */
  readonly events: EventTape;
}

/** Sanitises and interprets the file, then packs what the page needs. */
export function analyseBytes(bytes: Uint8Array, request: PreviewRequest, onProgress?: (p: PreviewProgress) => void): Analysed {
  const dialect = previewDialect(request.dialect);
  const spans = lineSpans(bytes);
  const fileLines = spans.length / 2;
  // Detail is a renderer choice: always retain the one complete analysis.
  const liteBySize = false;
  const lite = false;
  onProgress?.({ phase: 'sanitise' });
  const text = latin1(bytes);
  const start = request.firmwareBuild === undefined ? OFFLINE_START : { ...OFFLINE_START, firmwareBuild: request.firmwareBuild };
  const optionalStop = request.optionalStop === true;
  const sanitized = sanitizeJob(text, dialect, { motion: OFFLINE_MOTION, start, optionalStop });
  onProgress?.({ phase: 'interpret' });
  const analysis = interpretJob(sanitized, dialect, { start, optionalStop, assumedPosition: true });
  onProgress?.({ phase: 'pack' });
  const sourceLines = sentSourceLines(sanitized);
  const segments = previewSegments(analysis);
  const cut = scanCutBounds(analysis);
  const units = fileUnits(text, spans);
  const headings = operationHeadings(bytes, spans);
  const report = analyzeProgram(analysis.events, { headings });
  const findings = indexFindings(analysis.findings);
  const shown = listVerdictsOf(analysis.findings, fileLines);
  return {
    findings,
    events: analysis.events,
    result: {
      lite,
      liteBySize,
      fileLines,
      segments: { ...segments, cut },
      text,
      hash: bytesHash(bytes),
      fileUnits: units && cut ? { ...units, width: cut.maxX - cut.minX, height: cut.maxY - cut.minY } : units,
      facts: { ...fileFacts(bytes, headings), depths: operationDepths(segments, sourceLines, report.operations) },
      verdicts: shown.verdicts,
      renumbered: shown.renumbered,
      routine: shown.routine,
      routineLines: shown.routineLines,
      sourceLines,
      frameTable: analysis.frameTable,
      fileNotes: analysis.fileNotes,
      cutSystems: analysis.cutSystems,
      tools: unnamedChanges(toolChanges(sanitized.lines, analysis)),
      // Play preview needs them only where the file is drawn.
      feeds: analysis.lineFeeds,
      bytes,
      spans,
      summary: {
        dialect: dialect.id,
        blocked: analysis.blocked,
        counts: findings.counts,
        fileLevel: findings.fileLevel.slice(0, MAX_SUMMARY_FINDINGS),
        blocks: analysis.findings.filter(f => f.severity === 'block'),
        warnings: analysis.findings.filter(f => f.severity === "warn"),
        bounds: analysis.bounds,
        stats: analysis.stats,
        assumedStart: true,
        envelope: null,
        wcsOrigin: [ZERO.X, ZERO.Y, ZERO.Z],
      },
      analysis: report,
      motionCoverage: motionCoverage(analysis.events, analysis.findings, bytes, spans),
      cam: camName(bytes, spans),
      fileTools: fileTools(bytes, spans),
    },
  };
}

/** The buffers moved (not copied) to the page. */
export function transferablesOf(result: PreviewResult): ArrayBuffer[] {
  const views: ArrayBufferView[] = [result.verdicts, result.sourceLines, result.bytes, result.spans, result.frameTable.lines, result.frameTable.offsets, result.frameTable.g92Lines, result.tools.lines, result.tools.tools, result.feeds, result.analysis.rapidDeltas];
  if (result.segments !== null) views.push(result.segments.vertices, result.segments.kinds, result.segments.lineToVertex, result.segments.lineMarks);
  const seen = new Set<ArrayBuffer>();
  for (const v of views) if (v.buffer instanceof ArrayBuffer) seen.add(v.buffer);
  return [...seen];
}
