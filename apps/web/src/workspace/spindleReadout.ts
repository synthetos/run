import { historyLine } from '../live/linkHistory.ts';
import type { MachineCoolant } from '@synthetos/library';
import { reportedRapid } from './rapidReport.ts';
import type { LiveView } from './model.ts';
import { spinDirection } from '../preview/spinDirection.ts';
import { coolantReadout } from './coolant.ts';

export const UNKNOWN = '—';

export interface Readout {
  readonly label: string;
  readonly value: string;
  readonly unit?: string;
  readonly title: string;
  /** Nothing to watch (coolant off, or nothing wired): the strip drops it first (strip-fit.css `is-off`). */
  readonly quiet?: boolean;
}

/** A number with a thin-space thousands separator, as the prototype shows them. */
export function num(n: number, digits = 0): string {
  const fixed = Math.abs(n).toFixed(digits);
  const [int, frac] = fixed.split('.') as [string, string | undefined];
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${n < 0 ? '−' : ''}${grouped}${frac === undefined ? '' : `.${frac}`}`;
}

/** A coordinate with three decimals and a true minus sign, or the em dash. */
export function coord(n: number | null | undefined): string {
  return typeof n === 'number' && Number.isFinite(n) ? `${n < 0 ? '−' : ''}${Math.abs(n).toFixed(3)}` : UNKNOWN;
}

type Snapshot = NonNullable<LiveView['message']>['snapshot'];
type Live = Snapshot['live'];

/** The spindle and coolant readouts the page shows. */
export const READOUT_KEYS = ['spe', 'spc', 'spd', 'sps', 'cof', 'com'] as const;

/**
 * The live state with each spindle and coolant readout taken from the status report when it carries it,
 * otherwise from the worker's read-only poll (`snapshot.values[token]`, answered with status 0). Pure.
 *
 * DISPLAY ONLY: these say what the outputs were last driven to, each sampled on its own. Nothing that
 * pauses, stops or decides anything reads them (SAFETY §4.4); the worker's reducer ignores them too.
 */
export function displayReadouts(snapshot: Snapshot | null | undefined): Live | undefined {
  if (snapshot === null || snapshot === undefined) return undefined;
  const live = snapshot.live;
  const merged: Record<string, unknown> = { ...live };
  for (const key of READOUT_KEYS) {
    if (reported(live[key])) continue;
    const polled = snapshot.values[key];
    if (polled !== undefined && polled.status === 0 && reported(polled.value)) merged[key] = polled.value;
  }
  return merged as unknown as Live;
}

/** Shown when the board's status list (its answer to `{sr:null}`) does not carry a readout. */
export const NOT_REPORTED = 'Not reported';

export const SPINDLE_TITLE =
  'What the controller reports it is driving the spindle output to, from its status reports. The speed is the commanded speed after the controller’s limits, never a measured one: TinyG has no speed sensor. A command queued behind a move shows only once it runs. For display only: never rely on it for safety.';
export const COOLANT_TITLE =
  'What the controller reports it is driving the flood and mist outputs to, from its status reports. A command queued behind a move shows only once it runs. For display only: never rely on it for safety.';

function reported(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Neither readout of a pair is known (from the status list or a poll): a dash, or "not reported" when the board's status list lacks them. */
function missing(live: Live | undefined, keys: readonly string[]): string {
  const list = live?.srList;
  return list !== undefined && !keys.some((k) => list.includes(k)) ? NOT_REPORTED : 'Unknown';
}

function spindleDirection(spc: Live['spc'], live: Live | undefined): string | null {
  if (spc === 1) return 'CW';
  if (spc === 2) return 'CCW';
  return live?.spd === 0 ? 'CW' : live?.spd === 1 ? 'CCW' : null;
}

/**
 * The spindle as the board reports it (edge-next `spe`, `spc`, `spd`, `sps`): "On · CW · 18 000 rpm
 * commanded", "Off", or the dash. Display only (each field is sampled on its own; outputs as driven).
 */
export function spindleText(live: Live | undefined): string {
  const spe = live?.spe;
  const spc = live?.spc;
  if (!reported(spe) && !reported(spc)) return missing(live, ['spe', 'spc']);
  const on = reported(spe) ? spe === 1 : spc === 1 || spc === 2;
  if (!on) return 'Off';
  const parts = ['On'];
  const dir = spindleDirection(spc, live);
  if (dir !== null) parts.push(dir);
  const sps = live?.sps;
  if (reported(sps)) parts.push(`${num(sps)} rpm commanded`);
  return parts.join(' · ');
}

/** Flood (`cof`) and mist (`com`) as the board reports them: "Off", "Flood", "Mist", "Flood and mist", or the dash. */
export function coolantText(live: Live | undefined): string {
  const cof = live?.cof;
  const com = live?.com;
  if (!reported(cof) && !reported(com)) return missing(live, ['cof', 'com']);
  const on = [cof === 1 ? 'Flood' : null, com === 1 ? 'mist' : null].filter((x): x is string => x !== null);
  if (on.length === 0) return reported(cof) && reported(com) ? 'Off' : cof === 0 ? 'Flood off' : 'Mist off';
  return on.length === 2 ? 'Flood and mist' : on[0] === 'mist' ? 'Mist' : 'Flood';
}

/** The board reports the spindle on (`spe` 1). Only for the "Paused · spindle still on" wording; never a decision. */
export function spindleReportedOn(view: LiveView): boolean {
  return spindleState(view.message?.snapshot).live?.spe === 1;
}

export function feedUnits(view: LiveView | null): string {
  const u = view?.message?.dro?.units ?? null;
  return u === 'in' ? 'in/min' : u === 'mm' ? 'mm/min' : 'units/min';
}

/** The Coolant readout, named by what the machine says is wired (owner 2026-11-18, 152; coolant.ts). */
function coolantReadoutOf(live: Live | undefined, kind: MachineCoolant | null | undefined): Readout {
  const value = coolantReadout(live, kind ?? null);
  return { label: 'Coolant', value, title: COOLANT_TITLE, ...(value === 'Not used' || value.endsWith(' off') ? { quiet: true } : {}) };
}

/** A lost connection leaves the old report in the snapshot. Never animate or label it as current. */
export function spindleState(snapshot: Snapshot | null | undefined) {
  const lost = snapshot?.overlays.includes('LOST') === true;
  const live = lost ? undefined : displayReadouts(snapshot);
  return { live, lost, text: spindleText(live), spin: lost ? null : spinDirection(live) };
}

/** `programmed` is null in a rapid, and until the board reports one: then only the actual speed is shown. */
function feedDisplay(vel: number | null, programmed: number | null) {
  const actual = vel === null ? 'Unknown' : num(vel);
  return programmed === null ? actual : actual + ' / ' + num(programmed);
}

/** The feed as the strip and the Live job tab show it. */
export function feedReadout(snapshot: Snapshot | null | undefined) {
  const { live } = spindleState(snapshot);
  const programmed = typeof live?.feed === 'number' && !reportedRapid(snapshot) ? live.feed : null;
  return { programmed, value: feedDisplay(typeof live?.vel === 'number' ? live.vel : null, programmed) };
}

export function readouts(view: LiveView, coolant: MachineCoolant | null | undefined): readonly Readout[] {
  const { live, text } = spindleState(view.message?.snapshot);
  const line = typeof live?.line === 'number' && live.line > 0 ? live.line : null;
  const { programmed, value: feedValue } = feedReadout(view.message?.snapshot);
  return [
    {
      label: 'Feed',
      value: feedValue,
      unit: feedValue === 'Unknown' ? '' : feedUnits(view),
      title: programmed === null ?'Actual feed reported by the controller.' : 'Actual / commanded feed reported by the controller.',
    },
    { label: 'Spindle', value: text, title: SPINDLE_TITLE },
    coolantReadoutOf(live, coolant),
    jobReadout(view, line),
  ];
}

const JOB_ACTIVE = new Set(['running', 'draining', 'ending', 'pausing', 'paused', 'refused', 'outputsOff', 'toolChange', 'breakpoint', 'programStop', 'resuming']);

/**
 * The strip's Job readout (C5): the FILE line the board is on while a job runs, as the job card and the G-code list
 * count them, never the board's own line count (which includes the lines Run adds); "No job running" otherwise.
 */
function jobReadout(view: LiveView, boardLine: number | null): Readout {
  if (view.message?.snapshot.overlays.includes('LOST')) return { label: 'Job', value: 'Connection lost', title: 'Connection lost' };
  const job = view.message?.snapshot.job ?? null;
  if (job?.phase === 'failed' && job.message) return { label: 'Job', value: job.message, title: job.message };
  if (job === null || !JOB_ACTIVE.has(job.phase)) return outsideJob(view, boardLine);
  if (job.phase === 'toolChange' && job.toolChange) return { label: 'Job', value: `Tool change at line ${job.toolChange.line}`, title: 'Tool change' };
  const at = job.executing;
  return at === null ? { label: 'Job', value: job.acked > 0 ? 'Waiting for the board’s report' : 'Starting', title: 'The board has not reported a job line yet.' } : { label: 'Job', value: `file line ${num(at.line)}`, title: `Last reported file line ${num(at.line)}` };
}

function outsideJob(view: LiveView, boardLine: number | null): Readout {
  const history = historyLine(view);
  if (history && view.message?.snapshot.overlays.includes('ORPHANED_MOTION')) {
    return { label: 'Job', value: 'Connection lost', title: history };
  }
  // Moves this page did not send (another program): the board's own line count, said as such.
  const moving = view.message?.snapshot.live.machineClass === 'running';
  if (moving && boardLine !== null) return { label: 'Job', value: `board line ${num(boardLine)}`, title: 'The board is running moves this page did not send; this is its own line count, not a file line.' };
  return { label: 'Job', value: 'No job running', title: 'No job is running.' };
}

interface SpindleRange { readonly low: number; readonly high: number }
export interface SpindleRanges { readonly cw: SpindleRange; readonly ccw: SpindleRange }

/** The configured PWM ranges, never measured speeds. Do not guess the other direction. */
export function spindleRanges(view: LiveView | null, snapshot: Snapshot | undefined): SpindleRanges | null {
  const cw = spindleRange(view, snapshot, 'cw');
  const ccw = spindleRange(view, snapshot, 'ccw');
  return cw && ccw ? { cw, ccw } : null;
}

/** One direction's range, whether or not the other one is set on the board. */
export function spindleRange(view: LiveView | null, snapshot: Snapshot | undefined, direction: keyof SpindleRanges): SpindleRange | null {
  if (!snapshot || snapshot.overlays.some(o => o === 'STALE' || o === 'LOST')) return null;
  if (!view || view.apply.kind === 'writing' || ['reading', 'idle', 'incomplete'].includes(view.readout.phase.kind)) return null;
  const { settings } = view.readout;
  const prefix = direction === 'cw' ? 'p1c' : 'p1w';
  const lo = settings[prefix + 'sl'];
  const hi = settings[prefix + 'sh'];
  if (typeof lo !== 'number' || typeof hi !== 'number' || !(hi > 0 && lo >= 0 && lo <= hi)) return null;
  return { low: lo, high: hi };
}

/** Where the speed field starts: 10000 rpm, moved inside the board's CW range once it is read. */
export function startRpm(ranges: SpindleRanges | null): number {
  if (!ranges) return 10000;
  const rpm = Math.max(Math.ceil(ranges.cw.low), Math.min(10000, Math.floor(ranges.cw.high)));
  return rpm >= 1 ? rpm : 10000;
}

export function spindleLimits(view: LiveView | null, snapshot: Snapshot | undefined): string | null {
  const ranges = spindleRanges(view, snapshot);
  if (!ranges) return null;
  const text = ({ low, high }: SpindleRange) => num(low) + '–' + num(high) + ' rpm';
  const cw = text(ranges.cw), ccw = text(ranges.ccw);
  return 'Board limits: ' + (cw === ccw ? cw : 'CW ' + cw + ' · CCW ' + ccw);
}
