/**
 * The DRO's view of a session snapshot (ROADMAP P1-07): work and machine
 * coordinates, the active work coordinate system with its offsets, homed
 * flags, and the live position marker, each labelled with its source and
 * age.
 *
 * - Push-driven (amendment 2026-11-02): machine and work position come from
 *   the connect-time read (the `mpo` and `pos` groups) and then from pushed
 *   status reports, whose list the session set to carry `mpox`.. and
 *   `posx`... Reports are change-filtered: an unchanged value is not sent
 *   again. At rest a live link maintains the last observation. During
 *   motion only coordinate observations renew it. The badge uses the
 *   session's silence window (STALE). Nothing polls.
 * - The marker is the work position as the board reports it (`posx`..,
 *   in its units): the coordinates the G-code is written in, a G92 offset
 *   included (@cite EN canonical_machine.c:389-407). *Amended 2026-11-07
 *   (G92 frame fix):* it was `mpo` minus the `ofs` read before the job,
 *   which a job's own G92 leaves stale, so it disagreed with the G-code by
 *   the G92 offset. Without a reported X, Y and Z there is no marker. Where
 *   the tool sits in the drawing is the preview's to work out from the file
 *   line the board reports (gcode frames.ts), not this view's.
 * - `g92` says the position includes a temporary offset now
 *   (temporaryOffset.ts); false when that cannot be told.
 *
 * Pure: the same snapshot and `now` always give the same view.
 */
import { stationaryDisplay, positionTime } from './session/positionTime.ts';
import { DEFAULT_TIMINGS, type Axis } from './session/types.ts';
import type { SessionSnapshot } from './session/snapshot.ts';
import { totalOffsetOld } from './offsetParts.ts';
import { temporaryOffsetActive } from './temporaryOffset.ts';

export const DRO_AXES: readonly Axis[] = Object.freeze(['x', 'y', 'z', 'a', 'b', 'c']);
/** Red at the silence window with the heartbeat on (the default timings). */
export const LAG_RED_MS = DEFAULT_TIMINGS.reportSilenceMs;
/** Amber at 80 % of it. */
export const LAG_AMBER_MS = LAG_RED_MS * 0.8;

/** The lag thresholds of a snapshot's silence window. */
export function lagThresholds(s: SessionSnapshot): { readonly amberMs: number; readonly redMs: number } {
  // Busy states can suppress heartbeats. Keep the age visible, but only the watchdog's
  // STALE overlay changes the colour while awaiting its ENQ reply. Structured
  // clone preserves Infinity when the page ages these samples between updates.
  if (stationaryDisplay(s)) return { amberMs: Infinity, redMs: Infinity };
  return { amberMs: s.link.silenceMs * 0.8, redMs: s.link.silenceMs };
}

export type Lag = 'none' | 'fresh' | 'amber' | 'red';

export interface DroAxis {
  readonly axis: Axis;
  /** Machine position, mm (connect-time read, then pushed reports); null when not known yet. */
  readonly machine: number | null;
  /** Work position from the status report, in the board's units; null when not reported. */
  readonly work: number | null;
  /** From a read of `hom`; null when not read. */
  readonly homed: boolean | null;
  /** Display only: the numbers before a press that still waits to be sent, while `machine` and `work` are null. */
  readonly last?: { readonly machine: number | null; readonly work: number | null };
}

export interface DroWcs {
  /** `G54`..`G59`, `G53` for machine coordinates, or null when `coor` was not read. */
  readonly code: string | null;
  /** The active system's offsets (`g5x` read), or null. */
  readonly offsets: Readonly<Partial<Record<Axis, number>>> | null;
  /** Total current offsets (`ofs` read, including G92), or null: also while it is not the total of the offsets in force. */
  readonly total: Readonly<Partial<Record<Axis, number>>> | null;
}

export interface DroMarker {
  /** Work position as reported, in the board's units. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly units: 'mm' | 'in' | null;
  /** A G92 offset is part of the position now (temporaryOffset.ts). */
  readonly g92: boolean;
  readonly ageMs: number;
  readonly lag: Lag;
}

export interface DroView {
  readonly axes: readonly DroAxis[];
  readonly machineSource: { readonly label: 'status report'; readonly at: number | null; readonly ageMs: number | null; readonly lag: Lag };
  /** Work position is whatever the last status report carried (filtered reports repeat nothing). */
  readonly workSource: { readonly label: 'status report' };
  readonly units: 'mm' | 'in' | null;
  readonly wcs: DroWcs;
  readonly marker: DroMarker | null;
}

function numbers(value: unknown): Readonly<Partial<Record<Axis, number>>> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const out: Partial<Record<Axis, number>> = {};
  for (const axis of DRO_AXES) {
    const v = (value as Record<string, unknown>)[axis];
    if (typeof v === 'number' && Number.isFinite(v)) out[axis] = v;
  }
  return out;
}

/** A read value, only when it answered with status 0. */
function readOk(s: SessionSnapshot, token: string): unknown {
  const r = s.values[token];
  return r !== undefined && r.status === 0 ? r.value : undefined;
}

export function lagOf(ageMs: number | null, stale: boolean, thresholds: { readonly amberMs: number; readonly redMs: number } = { amberMs: LAG_AMBER_MS, redMs: LAG_RED_MS }): Lag {
  if (ageMs === null) return 'none';
  if (stale || ageMs >= thresholds.redMs) return 'red';
  return ageMs >= thresholds.amberMs ? 'amber' : 'fresh';
}

function machineSource(s: SessionSnapshot, now: number, known: boolean, missing: readonly string[]): DroView['machineSource'] {
  // Preserve the watchdog warning during an outage. After recovery wait for
  // the endpoint read before labelling a partially masked position live.
  const at = positionTime(s, known && (!missing.length || s.overlays.includes('STALE')) ? s.live.mpoAt : undefined) ?? null;
  const ageMs = at === null ? null : Math.max(0, now - at);
  const lag = lagOf(ageMs, s.overlays.includes('STALE'), lagThresholds(s));
  return Object.freeze({ label: 'status report', at, ageMs, lag });
}

export function droView(s: SessionSnapshot, now: number): DroView {
  const known = Object.keys(s.live.mpo).length > 0;
  const mpo = known ? s.live.mpo : null;
  const missing = missingEndpoints(s);
  const hom = numbers(readOk(s, 'hom'));
  const coor = s.live.coor ?? readOk(s, 'coor');
  const code = typeof coor === 'number' && Number.isInteger(coor) && coor >= 0 && coor <= 6 ? `G${53 + coor}` : null;
  const offsets = code !== null && code !== 'G53' ? numbers(readOk(s, code.toLowerCase())) : null;
  const total = totalOffsetOld(s) ? null : numbers(readOk(s, 'ofs'));
  // Display only (OD-19): the reported positions are in the units of the reports that carried them, so the label
  // follows the live view; nothing written depends on it.
  const unitValue = s.live.unit ?? readOk(s, 'unit');
  const units = unitValue === 1 ? 'mm' : unitValue === 0 ? 'in' : null;
  const axes = axisRows(s, mpo, hom, missing);
  const marker = workMarker(s, now, units, missing);
  return Object.freeze({
    axes: Object.freeze(axes),
    machineSource: machineSource(s, now, known, missing),
    workSource: Object.freeze({ label: 'status report' }),
    units,
    wcs: Object.freeze({ code, offsets, total }),
    marker,
  });
}

function axisRows(s: SessionSnapshot, mpo: SessionSnapshot['live']['mpo'] | null, hom: ReturnType<typeof numbers>, missing: readonly string[]) {
  return DRO_AXES.map((axis) => {
    const sample = Object.freeze({ machine: mpo?.[axis] ?? null, work: s.live.pos[axis] ?? null });
    return Object.freeze({
      axis,
      ...(missing.includes(axis) ? { machine: null, work: null, ...(s.motion?.lastKnown ? { last: sample } : {}) } : sample),
      homed: hom === null ? null : hom[axis] === 1 && s.notices.homedAxes?.some(a => a === axis) === true,
    });
  });
}

// After settling, mask only the unresolved coordinates. During motion the
// marker and the DRO keep the most recent actual sample and its own age.
function missingEndpoints(s: SessionSnapshot): readonly string[] {
  const { awaitingAxes, missingAxes } = s.live;
  if (!s.base.startsWith('IDLE_') || s.live.xyzAt !== undefined) return [];
  if (Array.isArray(awaitingAxes)) return awaitingAxes;
  return missingAxes ?? ['x', 'y', 'z'];
}

function workMarker(s: SessionSnapshot, now: number, units: DroView['units'], missing: readonly string[]): DroMarker | null {
  if (missing.length) return null;
  let marker: DroMarker | null = null;
  const pos = s.live.pos;
  const at = positionTime(s, s.live.posAt);
  const rxAge = at === undefined ? null : Math.max(0, now - at);
  if (rxAge !== null && (['x', 'y', 'z'] as const).every((a) => typeof pos[a] === 'number' && Number.isFinite(pos[a]))) {
    marker = Object.freeze({ x: pos.x as number, y: pos.y as number, z: pos.z as number, units, g92: temporaryOffsetActive(s) === true, ageMs: rxAge, lag: lagOf(rxAge, s.overlays.includes('STALE'), lagThresholds(s)) });
  }
  return marker;
}
