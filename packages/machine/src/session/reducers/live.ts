import { invalidateStop } from '../stopNotice.ts';
import { spindleReport } from '../spindleGuard.ts';
import { speedEndpoint } from '../settingWrite.ts';
import { forgetHomed } from '../homedAxes.ts';
import { noteCarriedOut } from '../jobCommanded.ts';
import { reportedMotion } from '../probeMotion.ts';
import {
  mapStat,
  type JsonObject,
  type JsonValue,
  type StatusReport
} from '@synthetos/protocol';
import {
  type LiveState
} from '../types.ts';
import type { ReducerDeps } from './deps.ts';
import { clearQueue } from './dropQueue.ts';
import { slowingDown } from './secondTry.ts';
import { goOnAfterStop, stopQuestions } from './stopWish.ts';
import type { Tx } from './transaction.ts';

// Count speed observations, not UI snapshots or unrelated heartbeats.
function observeSearch(live: LiveState, velocity: JsonValue | undefined): LiveState {
  if (!live.interruptedHome || live.stat !== 5 || live.hold !== 0 || live.vel !== 0) {
    if (!live.searchStill) return live;
    const { searchStill: _clear, ...rest } = live;
    return rest;
  }
  if (velocity !== 0 || live.lastRxAt === undefined) return live;
  const since = live.searchStill?.since ?? live.lastRxAt;
  return { ...live, searchStill: { since, confirmed: live.lastRxAt - since >= 250 } };
}

function positionSample(live: LiveState, fields: JsonObject): LiveState {
  // Only a single report can establish a work/machine coordinate pair.
  const pairedAxes = (['x', 'y', 'z'] as const).filter(a => Number.isFinite(fields['pos' + a]) && Number.isFinite(fields['mpo' + a]));
  if (pairedAxes.length) live = { ...live, pairedAxes };
  if (live.awaitingAxes === undefined && ['mpox', 'mpoy', 'mpoz'].every(k => Number.isFinite(fields[k])) && live.lastRxAt !== undefined) {
    live = { ...live, xyzAt: live.lastRxAt };
  }
  return live;
}

/** Pure transition handlers: only the local transaction changes; all I/O remains ordered effects. */
export function mergeLive(t: Tx, fields: JsonObject, deps: ReducerDeps): void {
  const { withNumber } = deps;
  let live = t.s.live;
  for (const [key, v] of Object.entries(fields)) {
    if (typeof v === 'number' && Number.isFinite(v)) live = withNumber(t, live, key, v);
  }
  live = observeSearch(positionSample(live, fields), fields['vel']);
  t.set({ live: spindleReport(live, fields) });
  // A flush may report the tail of the queue. Keep only this run's pre-stop status lines.
  const job = t.s.job;
  const n = fields['line'];
  if (typeof n === 'number' && job !== null && jobLineReport(job, n) && !job.stopping && deps.features.jobActive?.(t.s)) {
    noteCarriedOut(t, job, n - 1); // the board is at line n, so the lines before it are done
    deps.features.patchJob?.(t, { reportedLine: n });
  }
}

/** A line this run has sent, and not one before the program stop it has already come to (jobLocationState.ts). */
function jobLineReport(job: NonNullable<Tx['s']['job']>, n: number): boolean {
  return Number.isInteger(n) && n >= Math.max(1, job.restedAt ?? 1) && n <= job.next;
}

export function withNumber(t: Tx, message: { live: LiveState; key: string; v: number; }, deps: ReducerDeps): LiveState {
  const { live, key, v } = message;
  const { dialectOf, AXES } = deps;
  if (key === 'stat') {
    const dialect = dialectOf(t.s);
    const machineClass = dialect === null ? undefined : mapStat(dialect, v);
    if (machineClass && deps.MOTION_CLASSES.has(machineClass)) invalidateStop(t);
    return { ...live, stat: v, ...(machineClass ? { machineClass } : {}) };
  }
  if (key === 'vel' && v !== 0) invalidateStop(t);
  // These are the unchanged scalar cases; spindle/coolant values remain display-only.
  if (['hold', 'vel', 'qr', 'ex', 'line', 'unit', 'feed', 'tool', 'spe', 'spc', 'spd', 'sps', 'cof', 'com', 'home', 'coor', 'dist'].includes(key)) return { ...live, [key]: v };
  for (const axis of AXES) {
    if (key === `pos${axis}`) return { ...live, pairedAxes: [], posAt: live.lastRxAt as number, pos: { ...live.pos, [axis]: v } };
    if (key === `mpo${axis}`) return { ...live, pairedAxes: [], mpoAt: live.lastRxAt as number, mpo: { ...live.mpo, [axis]: v } };
  }
  return live;
}

// Only pushed reports carry filtered position evidence. A heartbeat or a scalar
// poll can establish liveness, but neither confirms a moved axis.
function filteredPosition(t: Tx, sr: JsonObject, at: number, prior: LiveState): void {
  const { awaitingAxes, ...live } = t.s.live;
  if (awaitingAxes === undefined || typeof awaitingAxes === 'string') return;
  // Do not accumulate intermediate reports. An unchanged copy of the starting
  // point or a terminal stat without the moved axes cannot verify the endpoint.
  if (live.vel !== 0 || !['idle', 'end', 'programStop', 'held'].some(kind => kind === live.machineClass)) return;
  if (t.s.motion && !Number.isFinite(sr['stat']) && sr['vel'] !== 0) return;
  if (!awaitingAxes.every(a => Number.isFinite(sr['mpo' + a]) && live.mpo[a] !== prior.mpo[a])) return;
  t.set({ live: { ...live, xyzAt: at } });
}

// A push cannot prove off. A contradiction retires this gate, even if the
// very next push reports off again before the serial writer runs.
function interruptRange(t: Tx, sr: JsonObject, deps: ReducerDeps): void {
  const w = t.s.settingWrite;
  if (!w || (w.phase !== 'gate' && w.phase !== 'writing') || !speedEndpoint(w.key)) return;
  if (['spe', 'spc'].some(k => Object.hasOwn(sr, k) && sr[k] !== 0)) {
    deps.interruptSettingWrite(t, 'the spindle is not confirmed off');
  }
}

export function onStatusReport(t: Tx, message: { report: StatusReport; at: number; }, deps: ReducerDeps): void {
  const { report, at } = message;
  const { mergeLive, features, MOTION_CLASSES } = deps;
  // Before a dialect is known, stat 5–10 are the common RUN through JOG entries (PN §8).
  // Remember positive evidence across later quiet reports, only for this identification attempt.
  if (t.s.probe && reportedMotion(report.sr)) t.set({ probe: { ...t.s.probe, motionReported: true } });
  const prior = t.s.live;
  interruptRange(t, report.sr, deps);
  mergeLive(t, report.sr);
  observeHome(t, report);
  if (confirmsOff(t.s, report.sr, at)) t.set({ live: { ...t.s.live, outputsOff: true } });
  filteredPosition(t, report.sr, at, prior);
  t.set({ live: { ...t.s.live, pushedInMotion: true } });
  // Homing (amendment 2026-11-02): a pushed report says when the cycle may have ended; polled reads confirm it.
  features.onMotionReport?.(t, report.sr, at);
  if ((t.s.base !== 'IDENTIFYING' && t.s.base !== 'READING') || slowingDown(t)) return;
  const live = t.s.live;
  const moving = (typeof report.sr['vel'] === 'number' && report.sr['vel'] !== 0) || (live.machineClass !== undefined && MOTION_CLASSES.has(live.machineClass) && 'stat' in report.sr);
  if (moving) {
    // PN §2.3 step 0: unsolicited reports showing motion while connecting.
    t.addOverlay('ORPHANED_MOTION');
    if (t.s.classification === null) {
      clearQueue(t, deps);
      stopQuestions(t);
    }
  }
  goOnAfterStop(t, deps);
}

/** Merges one state read into the live values (scalars, and the `mpo`/`pos` groups). */
export function mergeStateValue(t: Tx, message: { token: string; value: JsonValue | undefined; }, deps: ReducerDeps): void {
  const { token, value } = message;
  const { withNumber, isObject, mergeLive } = deps;
  if (typeof value === 'number' && Number.isFinite(value)) {
    t.set({ live: observeSearch(spindleReport(withNumber(t, t.s.live, token, value), { [token]: value }, true), token === 'vel' ? value : undefined) });
    return;
  }
  if ((token === 'mpo' || token === 'pos') && isObject(value)) {
    const fields: Record<string, JsonValue> = {};
    for (const [axis, v] of Object.entries(value)) fields[`${token}${axis}`] = v;
    if (token === 'mpo' && ['mpox', 'mpoy', 'mpoz'].every(k => Number.isFinite(fields[k]))) {
      const { awaitingAxes: _pending, missingAxes: _missing, ...live } = t.s.live;
      // A full linear read does not verify an omitted rotary endpoint.
      if (live.mpo.a !== undefined && !Number.isFinite(fields['mpoa'])) {
        const { a: _oldA, ...mpo } = live.mpo;
        t.set({ live: { ...live, mpo } });
      } else t.set({ live });
    }
    mergeLive(t, fields);
  }
}

export function bindLive(deps: ReducerDeps): Pick<ReducerDeps, 'mergeLive' | 'withNumber' | 'onStatusReport' | 'mergeStateValue'> {
  return {
    mergeLive: (t, fields) => mergeLive(t, fields, deps),
    withNumber: (t, live, key, v) => withNumber(t, { live: live, key: key, v: v }, deps),
    onStatusReport: (t, report, at) => onStatusReport(t, { report: report, at: at }, deps),
    mergeStateValue: (t, token, value) => mergeStateValue(t, { token: token, value: value }, deps),
  };
}

// Require the five zeros in this single push. A merge with cached values
// would silently turn a partial update into evidence about other outputs.
function confirmsOff(s: Tx['s'], sr: JsonObject, at: number): boolean {
  const l = s.live;
  return l.outputsOff === false && at > (l.outputsRevokedAt as number)
    && s.base.startsWith('IDLE_') && s.motion === null && s.overlays.length === 0
    && l.hold === 0 && l.vel === 0 && ['idle', 'end', 'programStop'].includes(l.machineClass as string)
    && ['spe', 'spc', 'sps', 'cof', 'com'].every(key => sr[key] === 0);
}

function observeHome(t: Tx, report: StatusReport): void {
  if (report.sr['home'] === 0 && t.s.motion?.op !== 'home') {
    forgetHomed(t);
    if (t.s.base === 'IDLE_HOMED') t.set({ base: 'IDLE_UNHOMED' });
  }
}
