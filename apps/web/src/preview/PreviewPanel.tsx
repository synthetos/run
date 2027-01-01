/**
 * The preview container (ROADMAP TB-03): owns the preview state and the
 * `gcode.worker` client, and fills the pure PreviewView with the drawing and
 * the list. Hydrates the idle sheet the build prerendered.
 *
 * Nothing here reaches a machine: the worker has no transport.
 */
import { h, type ComponentChild } from 'preact';
import type { ReadonlySignal } from '@preact/signals';
import type { Finding } from '@synthetos/gcode';
import { useEffect, useMemo } from 'preact/hooks';
import type { Estimate, PlannerProfile } from '@synthetos/advisor';
import { usePreviewFile, type PreviewFile, type PreviewFileOptions } from './usePreviewFile.ts';
import type { PreviewResult } from '../gcode-worker/pipeline.ts';
import { executingFileLine, fileKey } from './gcodeList.ts';
import { LineList } from './LineList.tsx';
import { Preview3D } from './Preview3D.tsx';
import { PreviewSvg } from './PreviewSvg.tsx';
import { PreviewView, type PreviewSlots, type PreviewViewActions, type PreviewViewState } from './PreviewView.tsx';
import type { JobScene } from './sceneModel.ts';
import { pickLabel, scenePart, type ScenePart } from './sceneSettings.ts';
import type { ActiveTool } from './activeTool.ts';
import { useActiveTool, type ActiveToolJob } from './useActiveTool.ts';
import { scrubbedToolAt } from './previewMarker.ts';
import { useCarve, type CarveInfo } from './useCarve.ts';
import { carveTarget, useLiveCarve, type LiveCarveJob } from './liveCarve.ts';
import { useLiveFollower } from './useLiveFollower.ts';
import { useToolColors, type ToolColorView } from './useToolColors.ts';
import { usePlay, type PlayView } from './usePlay.ts';
import type { CarveWorkerLike, PlannerOverlay, SpinDirection, Vec3 } from '@synthetos/gcode-view';
import { useSustained } from './useSustained.ts';

/** What a layout gets to arrange: the state, the actions and the rendered pieces. */
export interface PreviewParts {
  readonly state: PreviewViewState;
  readonly actions: PreviewViewActions;
  readonly slots: PreviewSlots;
  /** The live marker, for a layout that shows it elsewhere. */
  readonly live: LiveMarkerView | null;
  /** The job's scene drawn under the path, or null. */
  readonly scene: JobScene | null;
  /** The tool as handed to the drawing, in the path's frame (mm), or null: the layout exposes it as `data-tool`. */
  readonly toolInPath: Vec3 | null;
  /** The planner model's time for the open file on a machine with these settings (docs/design/ANALYZE.md slice 2). */
  readonly estimate: (profile: PlannerProfile) => Promise<Estimate>;
  /** The tool the 3D marker shows (activeTool.ts), or null before a file is open. */
  readonly tool: ActiveTool | null;
  /** True when the marker is the planned position at the scrubbed line (no board), not a reported one. */
  readonly markerPreview: boolean;
  /** The stock carving for the key (cell size, uncarved lines, progress), or null when nothing is carved. */
  readonly carve: CarveInfo | null;
  /** Colour by tool: the legend for the key. */
  readonly tools: ToolColorView;
  /** Play preview (OD-25): its controls and notice read this. */
  readonly play: PlayView;
  /** The planner view of a running job, or null: its legend shows while it is on. */
  readonly planner: PlannerOverlay | null;
  /** The planner has starved for longer than half a second while the job runs (the "Planner starved" note). */
  readonly starved: boolean;
  /** The spindle as the board reports it (the marker turns; under reduced motion a badge says so). */
  readonly spin: SpinDirection | null;
}

export interface PreviewPanelProps extends PreviewFileOptions {
  /** Starts the carve worker (useCarve.ts); null or absent for no stock carving. */
  readonly spawnCarve?: (() => CarveWorkerLike) | null;
  /** The T number the user chose as already in the spindle (Analyze), carving the lines before the first tool change; null for none. */
  readonly spindleTool?: number | null;
  /** P1-07: the live position readout (the reported work position), read out under both views. */
  readonly marker?: ReadonlySignal<LiveMarkerView | null>;
  /**
   * The tool tip in the scene's machine coordinates (useLivePlacement), or in the path's own frame when there is
   * no scene; null draws no tool. It is drawn always, not only during a job, relative to the scene's path offset.
   */
  readonly tool?: Vec3 | null;
  /**
   * Arranges the pieces (the workspace Run view). Without it the panel is the TB-03 preview sheet
   * (PreviewView). Either way the state, the worker client and the drawing are the same.
   */
  readonly layout?: (parts: PreviewParts) => ComponentChild;
  /**
   * The line the controller reports executing (status report `line`), for the G-code list's Follow.
   * It is a host line number (Run renumbers every sent line), mapped to the file line through the
   * sent lines; null or 0 when nothing runs. Display only.
   */
  readonly reportedLine?: number | null;
  /** A G-code line's "Report a problem with this line" action (the workspace Run view). */
  readonly onReportLine?: (line: number) => void;
  /**
   * Phase 3 (SAFETY §4.4a): the running job's file lines, from the worker (which maps the reported line through its
   * own sanitised lines): the line executing and the last line sent. They take precedence over `reportedLine`.
   */
  readonly job?: (ActiveToolJob & { readonly stoppedLine?: number | null; readonly sentThrough: number | null; readonly carve?: LiveCarveJob }) | null;
  /** Phase 3: the planner view for the 3D drawing, from the preview's line indices (jobUi.plannerRanges). */
  readonly planner?: (sourceLines: Uint32Array) => PlannerView | null;
  /** Phase 3: the G-code list's breakpoints changed (the job gets them at once). */
  readonly onBreakpoints?: (lines: readonly number[]) => void;
  /** The job's scene (bed, stock, fixture, clamps and the planned zero), drawn under the path; null for the path alone. */
  readonly scene?: JobScene | null;
  /** A click on the bed, fixture, stock or a clamp in the drawing (sceneSettings.ts); without it nothing is pickable. */
  readonly onScenePick?: (part: ScenePart) => void;
  /** The tool number the board reports (`tool` in a status report), or null: the marker's tool when no job runs. */
  readonly boardTool?: number | null;
  /**
   * Play preview may be offered (OD-25): the workspace says so only when no job of this tab runs and the board is
   * not moving. Absent or false: no Play (the TB-03 sheet never has it).
   */
  readonly playAllowed?: boolean;
  /** The machine's rapid rate for Play at programmed speeds, mm/min, or undefined for the stated default. */
  readonly playRapid?: number;
  /** The spindle as the board reports it (spinDirection.ts): the live marker turns while it is on. */
  readonly spin?: SpinDirection | null;
  /**
   * A request to show a sent line (1-based), from Analyze's region links. Applied only while the panel still shows
   * the `preview` the request was made for: a link for another file is ignored.
   */
  readonly scrubTo?: ReadonlySignal<{ readonly preview: PreviewResult; readonly sent: number; readonly sourceLine?: number; readonly finding?: Finding | undefined; readonly range: { readonly from: number; readonly to: number } | null; readonly seq: number } | null>;
}

/** The planner view the 3D drawing shows during a job (gcode-view `PlannerOverlay`). */
export interface PlannerView {
  readonly cutEnd: number;
  readonly execEnd: number;
  readonly queuedEnd: number;
  readonly starving: boolean;
}

/**
 * The live work position as the board reports it (`posx`..: the coordinates the G-code is written in, a G92
 * offset included, in the board's units), with where it came from. Read out only: the drawing places the tool
 * from `tool`, mapped into the path's frame at the line the board reports (pathFrame.ts).
 */
export interface LiveMarkerView {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** The board's units; null or absent when not known (shown without a unit, as millimetres are). */
  readonly units?: 'mm' | 'in' | null;
  /** The position includes a G92 offset now. */
  readonly g92?: boolean;
  /** Age of the reported position when the window received it, ms. */
  readonly ageMs: number;
  readonly lag: 'none' | 'fresh' | 'amber' | 'red';
}

/** The readout's words while a G92 offset is part of the position. */
export const G92_ON = 'Temporary offset on (G92)';

/** A coordinate with three decimals and a true minus sign. */
function c3(n: number): string {
  return `${n < 0 ? '−' : ''}${Math.abs(n).toFixed(3)}`;
}

/**
 * The live tool position in plain words (WORKSPACE_TENETS 4): "Tool at X 1.000 Y 2.000 Z 3.000 · live",
 * or "· 1.5 s old" once the position is late. The work position the board reports, so it matches the G-code
 * line it runs; " in" after it in inches, and "· Temporary offset on (G92)" while a temporary offset is part of it
 * (safety-relevant, so it shows at both levels).
 */
export function markerText(m: LiveMarkerView): string {
  const age = m.lag === 'fresh' ? 'live' : `${(m.ageMs / 1000).toFixed(1)} s old`;
  return `Tool at X ${c3(m.x)} Y ${c3(m.y)} Z ${c3(m.z)}${m.units === 'in' ? ' in' : ''}${m.g92 === true ? ` · ${G92_ON}` : ''} · ${age}`;
}

const NO_OFFSET: Vec3 = [0, 0, 0];

function useScrub(scrubTo: PreviewPanelProps['scrubTo'], { state, result }: PreviewFile) {
  const scrubRequest = scrubTo?.value ?? null;
  // The highlighted range, drawn with the planner overlay's band (amber) while no job owns that overlay.
  const range = scrubRequest !== null && scrubRequest.preview === result ? scrubRequest.range : null;
  const highlight = state.scrub - 1;
  const highlightLine = state.sourceLine ?? result?.sourceLines[state.scrub - 1] ?? 0;
  const finding = scrubRequest?.preview === result && scrubRequest.sourceLine === state.sourceLine ? scrubRequest.finding : undefined;
  return { range, highlight, highlightLine, finding };
}

function usePreviewLines({ scrubTo, reportedLine = null, job = null, planner }: PreviewPanelProps, file: PreviewFile) {
  const { state, result } = file;
  const { range, highlight, highlightLine, finding } = useScrub(scrubTo, file);
  const listData = useMemo(() => (result === null ? null : { bytes: result.bytes, spans: result.spans, verdicts: result.verdicts, addedUnits: result.fileUnits?.choice === 'in' }), [result]);
  const listKey = useMemo(() => (result === null || state.fileName === null ? null : fileKey(state.fileName, result.bytes, result.hash)), [result, state.fileName]);
  const executingLine = result === null ? null : job !== null ? job.executing : executingFileLine(reportedLine, result.sourceLines);
  const jobPlanner = result === null || planner === undefined ? null : planner(result.sourceLines);
  const plannerView = jobPlanner ?? (range === null ? null : { cutEnd: range.from, execEnd: range.from, queuedEnd: range.to + 1, starving: true });
  // The "Planner starved" note: starving for longer than half a second while the job runs (owner, 2026-11-10).
  const starved = useSustained(jobPlanner?.starving === true, 500);
  return { listData, listKey, highlight, highlightLine, finding, executingLine, jobPlanner, plannerView, starved };
}

type PreviewLines = ReturnType<typeof usePreviewLines>;

function usePreviewTool(props: PreviewPanelProps, file: PreviewFile, live: LiveMarkerView | null) {
  const { playAllowed = false, playRapid, boardTool = null, spindleTool = null, job = null, tool = null } = props;
  const { state, setState, result, segments } = file;
  const activeTool = useActiveTool(result, state.scrub, job, boardTool, spindleTool);
  // No board position at all: the tool is drawn as a preview at the end of the scrubbed line.
  // Play preview (OD-25): the tool along the moves at programmed speeds; the scrubber follows the lines done.
  const play = usePlay({ segments: state.drawing === 'webgl' ? segments : null, feeds: result?.feeds ?? null, allowed: playAllowed, ...(playRapid === undefined ? {} : { rapidMmPerMin: playRapid }), onLines: (done) => { setState((s) => s.scrub === done ? s : { ...s, scrub: done, sourceLine: undefined }); } });
  // While Play runs its own tool shows the place; the scrubbed preview marker steps aside.
  const previewMarker = tool === null && live === null && !play.active ? scrubbedToolAt(segments, state.scrub) : null;
  return { activeTool, play, previewMarker };
}

function useLiveTools(props: PreviewPanelProps, { state, result }: PreviewFile) {
  const { spindleTool = null, job = null, scene = null, tool = null } = props;
  // The stock carved to the line before the one the board is executing while a job of this file runs (and held
  // there after it); otherwise to the scrubbed line, or with nothing scrubbed the whole file.
  const toolColors = useToolColors(state.drawing === 'webgl' ? result : null, spindleTool);
  const liveCarve = useLiveCarve(job?.carve ?? null, result?.hash ?? null, result?.sourceLines ?? null);
  // The tool is drawn only from `tool` (machine coordinates, or the path's frame without a scene): never from the
  // readout, whose work position is in the program's frame and units, not the drawing's.
  const offset = scene?.pathOffset ?? [0, 0, 0];
  const toolInPath: Vec3 | null = tool === null ? null : [tool[0] - offset[0], tool[1] - offset[1], tool[2] - offset[2]];
  return { toolColors, liveCarve, toolInPath };
}

function usePreviewCarve(props: PreviewPanelProps, file: PreviewFile, play: PlayView) {
  const { spawnCarve = null, spindleTool = null, scene = null } = props;
  const { result, state, segments } = file;
  const { toolColors, liveCarve, toolInPath } = useLiveTools(props, file);
  // The carve follows the tool along its line: Play's tool, or the drawn tool during a job (carveFollow.ts).
  const liveTips = useLiveFollower(liveCarve, state.scrub, state.drawing === 'webgl' ? segments : null, toolInPath);
  const carve = useCarve({ spawn: spawnCarve, result, layers: scene?.layers ?? null, pathOffset: scene?.pathOffset ?? NO_OFFSET, target: play.active ? play.completed : carveTarget(liveCarve, state.scrub), enabled: state.drawing === 'webgl', spindleTool, tips: play.active ? play.tips : liveTips });
  return { toolColors, toolInPath, carve };
}

function pathProps({ segments, state, result, fitRequest }: PreviewFile, scene: JobScene | null, highlight: number) {
  return {
    segments,
    detail: state.mode,
    coarseFirst: (result?.fileLines ?? 0) > 300_000,
    toolChanges: result?.tools.lines,
    sourceLines: result?.sourceLines,
    bounds: result?.summary.bounds ?? null,
    showRapids: state.showRapids,
    highlight,
    wcsOrigin: scene === null ? result?.summary.wcsOrigin ?? [0, 0, 0] as const : scene.zero,
    envelope: result?.summary.envelope ?? null,
    fitRequest,
  };
}

function usePreviewDrawing(props: PreviewPanelProps, file: PreviewFile, lines: PreviewLines, live: LiveMarkerView | null) {
  const { scene = null, onScenePick, spin = 0 } = props;
  const { state, setState, result, segments, view } = file;
  const { highlight, plannerView } = lines;
  const { activeTool, play, previewMarker } = usePreviewTool(props, file, live);
  const { toolColors, toolInPath, carve } = usePreviewCarve(props, file, play);
  const pick = scenePicking(onScenePick);
  const drawing = (segments === null || result === null) && scene === null ? undefined
    : state.drawing === 'webgl'
      ? h(Preview3D, {
          ...pathProps(file, scene, highlight),
          toolShape: activeTool?.shape ?? null,
          previewMarker,
          view,
          planner: plannerView,
          toolMarker: toolInPath,
          toolSpin: toolInPath === null ? 0 : (spin ?? 0),
          scene: scene?.layers ?? null,
          pathOffset: scene?.pathOffset ?? [0, 0, 0],
          carve: carve.feed,
          toolColors: toolColors.colors,
          play: play.feed,
          toolFocus: toolColors.focus,
          ...pick,
          onUnavailable: () => { setState((s) => ({ ...s, drawing: 'svg' })); },
        })
      : svgDrawing(props, file, toolInPath, live);
  return { drawing, activeTool, play, previewMarker, toolColors, toolInPath, carve };
}

function scenePicking(onScenePick: PreviewPanelProps['onScenePick']) {
  return onScenePick === undefined ? {} : {
    onPick: (tag: string) => { const part = scenePart(tag); if (part !== null) onScenePick(part); },
    pickLabel: (tag: string) => { const part = scenePart(tag); return part === null ? null : pickLabel(part); },
  };
}

function svgDrawing(props: PreviewPanelProps, file: PreviewFile, toolInPath: Vec3 | null, live: LiveMarkerView | null): ComponentChild {
  const { scene = null, onScenePick } = props;
  const { segments, state, result } = file;
  const highlight = state.scrub - 1;
  const pick = scenePicking(onScenePick);
  const svgMarker = toolInPath === null ? null : { x: toolInPath[0], y: toolInPath[1], lag: live?.lag ?? null };
  return h(PreviewSvg, { segments, showRapids: state.showRapids, highlight, envelope: result?.summary.envelope ?? null, marker: svgMarker, scene: scene?.layers ?? null, pathOffset: scene?.pathOffset ?? [0, 0, 0], ...(scene === null ? {} : { zero: scene.zero }), ...pick });
}

function previewActions({ analysisLocked = false, analysisDialect }: PreviewPanelProps, fileState: PreviewFile, play: PlayView): PreviewViewActions {
  const { state, setState, client, lastFile, load, setView, setFitRequest } = fileState;
  return {
    onUnits: fileState.onUnits,
    onFile: (file) => { load(file, analysisLocked ? state.dialect : analysisDialect ?? state.dialect, state.mode); },
    onDialect: (dialect) => {
      if (lastFile.current !== null) load(lastFile.current, dialect, state.mode);
      else setState((s) => ({ ...s, dialect }));
    },
    onMode: (mode) => { setState((s) => ({ ...s, mode })); },
    onCancel: () => {
      client.current?.cancel();
      lastFile.current = null;
      setState((s) => ({ ...s, status: 'idle', progress: null, fileName: null, result: null, error: null, scrub: 0 }));
    },
    onRapids: (showRapids) => { setState((s) => ({ ...s, showRapids })); },
    onScrub: (scrub, sourceLine) => {
      if (play.active) play.seekLine(scrub);
      setState((s) => ({ ...s, scrub, sourceLine }));
    },
    onFit: () => { setFitRequest((n) => n + 1); },
    onView: (preset) => { setView((v) => ({ preset, seq: v.seq + 1 })); },
  };
}

function previewSlots({ job = null, onReportLine, onBreakpoints }: PreviewPanelProps, lines: PreviewLines,
  { drawing, readout, fetchFindings }: { drawing: ComponentChild; readout: ComponentChild; fetchFindings: PreviewFile['fetchFindings'] }): PreviewSlots {
  const { listData, listKey, highlightLine, executingLine } = lines;
  return {
    ...(drawing === undefined ? {} : { drawing }),
    ...(readout === undefined ? {} : { marker: readout }),
    ...(listData === null ? {} : { list: h(LineList, { data: listData, highlightLine, revealLine: highlightLine, finding: lines.finding, fetchFindings, fileKey: listKey, executingLine, stoppedLine: job?.stoppedLine ?? null, sentThrough: job?.sentThrough ?? null, ...(onReportLine === undefined ? {} : { onReportLine }), ...(onBreakpoints === undefined ? {} : { onBreakpoints }) }) }),
  };
}

export function PreviewPanel(props: PreviewPanelProps): ComponentChild {
  const { marker, layout, scene = null, spin = 0 } = props;
  const live = marker?.value ?? null;
  const file = usePreviewFile(props);
  const { state, estimate, fetchFindings } = file;
  const lines = usePreviewLines(props, file);
  const { jobPlanner, starved } = lines;
  const { drawing, activeTool, play, previewMarker, toolColors, toolInPath, carve } = usePreviewDrawing(props, file, lines, live);
  const readout = live === null ? undefined : h('p', { class: `pv-marker-readout lag-${live.lag}`, 'data-preview': 'marker-readout', role: 'status' }, markerText(live));
  const actions = previewActions(props, file, play);
  // Analyze and the slider move the same playhead, only for the file the link came from.
  const request = props.scrubTo?.value;
  const result = file.result;
  useEffect(() => {
    if (!request || result === null || request.preview !== result) return;
    actions.onScrub?.(Math.min(request.sent, result.sourceLines.length), request.sourceLine);
  }, [request, result]);
  const slots = previewSlots(props, lines, { drawing, readout, fetchFindings });
  return layout === undefined ? h(PreviewView, { state, actions, slots }) : layout({ state, actions, slots, live, scene, toolInPath, estimate, tool: activeTool, markerPreview: previewMarker !== null && state.drawing === 'webgl', carve: carve.info, tools: toolColors, play, planner: jobPlanner, starved, spin: spin !== null && toolInPath === null ? 0 : spin });
}
