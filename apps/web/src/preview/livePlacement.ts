/**
 * The job placed by the live machine (FLOW_ANALYSIS §3 "Coordinate contract"): where the Run view's scene
 * draws the stock, its clamps, the toolpath and the tool once a board reports its position.
 *
 * Machine coordinates relate to the bed only once the position is established: homed, or set with G28.3
 * (both read back as `home` 1, all of X, Y and Z), and not since lost (the session's UNKNOWN overlay). A
 * board that powered up unhomed calls wherever it stopped 0, 0, 0, so until then the job is drawn as
 * planned and the tool at the planned zero plus the reported work position, the one frame that means
 * something before the machine knows where it is (mapped into the toolpath's frame, below).
 *
 * The bed, fixture, stock and clamps keep their job coordinates. Only the path and zero
 * marker follow the established work zero. The tool uses machine coordinates.
 *
 * The reported work position is in the program's frame, the toolpath in its own (gcode frames.ts): they
 * differ by the file's offsets at the line the board is on, a G92 above all (pathFrame.ts). So the tool in
 * the path's frame is the work position plus that offset, and once established the path's origin is the
 * machine position minus it: the path sits where the board really is cutting. *Amended 2026-11-07 (G92
 * frame fix):* the work position was taken as the path position, so a file with a G92 drew the tool off its
 * path by the G92 offset.
 *
 * Pure: the same scene, reports and frame give the same placement.
 */
import type { Vec3 } from '@synthetos/gcode-view';
import { PLANNED_FRAME, type LivePathFrame } from './pathFrame.ts';
import { liveFrame, type JobScene, type LiveFrame } from './sceneModel.ts';

type AxisValues = Readonly<Partial<Record<'x' | 'y' | 'z' | 'a' | 'b' | 'c', number>>>;

/** What a status-report snapshot tells the scene: positions, units, homing state and the overlays. */
export interface LiveReport {
  readonly mpo: AxisValues;
  readonly pos: AxisValues;
  readonly unit?: number;
  /** `home`: 1 once X, Y and Z are homed or set (G28.3). */
  readonly home?: number;
  /** The session's overlays; UNKNOWN means the position is not trusted. */
  readonly overlays?: readonly string[];
}

export interface LivePlacement {
  /** The scene to draw, with `notes` for its key. */
  readonly scene: JobScene;
  /** The tool tip in the scene's frame, or null until both positions are known. */
  readonly tool: Vec3 | null;
  /** Machine coordinates relate to the bed (homed or set, and trusted). */
  readonly established: boolean;
}

/** Z differences up to this many mm are not worth a note. */
export const Z_NOTE_MM = 0.5;

export const UNSET_NOTE = 'Machine position not set: the job is shown as planned, and the tool from its work position. Home or set the position to place it on the bed.';
export const UNTRUSTED_NOTE = 'Machine position not trusted: the job is shown as planned, and the tool from its work position. Home, or check the machine and confirm it, to place it on the bed.';

/** True when machine coordinates relate to the bed: `home` 1 and no UNKNOWN overlay. */
export function positionEstablished(live: LiveReport): boolean {
  return live.home === 1 && live.overlays?.includes('UNKNOWN') !== true;
}

/** The key's note while a line that sets a G92 is still to run: the drawing cannot know where the tool will be then. */
export function g92Note(line: number): string {
  return `Line ${String(line)} sets a temporary offset (G92): what follows it is cut from wherever the tool is when that line runs, so the drawing may move then.`;
}

/** The scene placed by a live report; the planned scene unchanged without one. `path` maps the work position into the path's frame. */
export function placeLive(planned: JobScene, live: LiveReport | null, path: LivePathFrame = PLANNED_FRAME): LivePlacement {
  const frame = live === null ? null : liveFrame(live);
  if (live === null || frame === null) return { scene: planned, tool: null, established: false };
  const g92 = path.nextG92 === null ? [] : [g92Note(path.nextG92)];
  if (!positionEstablished(live)) {
    const note = live.home === 1 ? UNTRUSTED_NOTE : UNSET_NOTE;
    return { scene: { ...planned, notes: [note, ...g92] }, tool: workTool(planned, frame, path.toPath), established: false };
  }
  const placed = placeJobAt(planned, pathZero(frame, path.toPath));
  return { scene: { ...placed, notes: [...placementNotes(planned, placed), ...g92] }, tool: frame.tool, established: true };
}

/**
 * The tool tip in the scene's frame: the reported machine position once established, else the planned zero plus
 * the tool in the path's frame. Null until both positions are known.
 */
export function liveTool(planned: JobScene, live: LiveReport, toPath: Vec3 = PLANNED_FRAME.toPath): Vec3 | null {
  const frame = liveFrame(live);
  if (frame === null) return null;
  return positionEstablished(live) ? frame.tool : workTool(planned, frame, toPath);
}

/** The tool tip in the path's own frame: the reported work position (mm) plus the program-to-path offset. */
export function toolInPath(frame: LiveFrame, toPath: Vec3): Vec3 {
  return [frame.tool[0] - frame.zero[0] + toPath[0], frame.tool[1] - frame.zero[1] + toPath[1], frame.tool[2] - frame.zero[2] + toPath[2]];
}

/** Where the path's origin is in machine coordinates once established: the machine position less the tool in the path's frame. */
export function pathZero(frame: LiveFrame, toPath: Vec3): Vec3 {
  return [frame.zero[0] - toPath[0], frame.zero[1] - toPath[1], frame.zero[2] - toPath[2]];
}

function workTool(planned: JobScene, frame: LiveFrame, toPath: Vec3): Vec3 {
  const z = planned.zero;
  const t = toolInPath(frame, toPath);
  return [z[0] + t[0], z[1] + t[1], z[2] + t[2]];
}

/* A board report cannot relocate material or workholding. */
export function placeJobAt(scene: JobScene, zero: Vec3): JobScene {
  if (scene.zero.every((v, i) => v === zero[i])) return scene;
  return { ...scene, pathOffset: zero, zero };
}

const fmt1 = (n: number): string => n.toFixed(1);

/** How the Z note starts: the Notes tab folds it into the work zero note (run/zeroNote.ts), which says the same. */
export const Z_NOTE_START = 'Work zero Z is ';

/** The notes of an established placement: the Z zero against the plan. */
export function placementNotes(planned: JobScene, placed: JobScene): string[] {
  const notes: string[] = [];
  const dz = placed.zero[2] - planned.zero[2];
  if (Math.abs(dz) > Z_NOTE_MM) {
    notes.push(`${Z_NOTE_START}${fmt1(Math.abs(dz))} mm ${dz < 0 ? 'below' : 'above'} the planned zero${zeroRef(planned)}. The toolpath is drawn where it will cut.`);
  }
  return notes;
}

/** "(the stock top)" or "(the stock bottom)" when the planned zero is at one of them. */
function zeroRef(scene: JobScene): string {
  const z = scene.zero[2];
  if (Math.abs(z - scene.heights.stockTop) < 1e-6) return ' (the stock top)';
  if (Math.abs(z - scene.heights.fixtureTop) < 1e-6) return ' (the stock bottom)';
  return '';
}
