/** Status, heartbeat and feed reports for the edge-next model. */
import '../marker.ts';
import type { HostPairs } from './hostJson.ts';
import { serialize, type OutObject, type OutValue } from './output.ts';
import { token } from './table.ts';
import { machineStatus, isAlarmed } from './edgeMachine.ts';
import { readValue } from './edgeValues.ts';
import { relaxedJson, println, eepromStall, boardTime } from './edgeOutput.ts';
import { T, ST, HOLD, SR_DEFAULTS } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

// =====================================================================
// Reports
// =====================================================================

export function srValues(board: EdgeState, all: boolean): OutObject {
  const out: Record<string, OutValue> = {};
  for (const key of board.srList) {
    const v = readValue(board, key);
    if (v === undefined) continue;
    const rendered = serialize(v);
    if (all || board.lastSr[key] !== rendered) out[key] = v;
  }
  return out;
}

export function snapshotSr(board: EdgeState): void {
  board.lastSr = {};
  for (const key of board.srList) {
    const v = readValue(board, key);
    if (v !== undefined) board.lastSr[key] = serialize(v);
  }
}

export function srDiffers(board: EdgeState): boolean {
  if (board.settings.num('sv') === 0 || board.reportsSuppressed) return false;
  return Object.keys(srValues(board, false)).length > 0;
}

/**
 * @behaviour EN-SR: filtered status reports (@cite EN settings/settings_default.h:79-84). A change against
 * the values last SENT records one timed request (first request wins: later changes do not move it); the
 * report prints `si` ms after that request and samples the values when it prints, so a state that comes and
 * goes in between never appears (report.c facts, firmware maintainer 2026-11-02; model limit LIM-EN-SR-TIMING).
 */
export function statusReportCallback(board: EdgeState, now: number): void {
  const sv = board.settings.num('sv');
  if (sv === 0 || board.reportsSuppressed) {
    board.srRequestAt = null;
    return;
  }
  if (board.srRequestAt === null) {
    if (!srDiffers(board)) return;
    board.srRequestAt = now;
  }
  if (now < board.srRequestAt + board.settings.num('si')) return;
  board.srRequestAt = null;
  const changed = srValues(board, sv === 2);
  if (Object.keys(changed).length === 0) return;
  for (const [k, v] of Object.entries(changed)) board.lastSr[k] = serialize(v);
  println(board, serialize({ sr: changed }, relaxedJson(board)));
  board.progress++;
}

/**
 * `{"hb":{...}}` every `hb` seconds while the link and the machine are quiet (model limit LIM-EN-RT-HB;
 * @cite EN runtime.c:54-93). Quiet: JSON mode, no byte in or out (receive and println restart the interval),
 * nothing unread, and the machine stopped with nothing held, flushing or queued (`_machine_quiet`, runtime.c:33-52).
 * Any activity restarts the interval; skipped beats are never made up.
 */
export function heartbeatCallback(board: EdgeState, now: number): void {
  if (board.hbS <= 0 || board.commMode !== 'json' || board.ring.count > 0 || board.partial !== '' || !machineQuiet(board)) {
    board.hbQuietSince = now;
    return;
  }
  // A small tolerance: the wake timer is due exactly at quietSince + hb, and float rounding must not make the
  // pass see it a hair early and reschedule forever.
  if (now - board.hbQuietSince < board.hbS * 1000 - 1e-6) return;
  println(board, serialize({ hb: { stat: machineStatus(board), hold: board.hold, up: uptime(board), qt: '' } }, false));
}

/**
 * The feed-limit push (option `feedLimit`, @behaviour EN-FEED-LIMIT-PUSH; @cite EN runtime.c:296-370): while a cycle
 * runs an `fs` summary every `fi` seconds, and one final summary once the cycle has ended. Model limit
 * LIM-EN-FEED-LIMIT: `ct` is the cycle time and `cd` 0; the per-cause counters `c` stay 0.
 */
export function feedLimitCallback(board: EdgeState, now: number): void {
  if (board.fi <= 0) return;
  if (board.options.feedLimitStep3 === true) {
    const line = board.feedGaps.tick(now, {
      off: isAlarmed(board) !== 0 || board.queueFlushRequested || board.jobKillRequested,
      paused: board.hold !== HOLD.OFF || board.programPaused,
      drained: board.motion.runtimeIdle() && board.motion.queue.length === 0,
      pending: board.ring.count > 0 || board.pool.some(l => l.kind === 'data'),
    });
    if (line !== null) println(board, line);
  }
  const running = board.cycle !== 'off';
  if (running) {
    if (!board.fiRunning) {
      board.fiRunning = true;
      board.fiNext = now + board.fi * 1000;
      board.fiSince = now;
    }
    if (now >= board.fiNext) {
      board.fiCycleMs += now - board.fiSince;
      board.fiSince = now;
      board.fiNext = now + board.fi * 1000;
      sendFs(board);
    }
    return;
  }
  if (board.fiRunning) {
    board.fiRunning = false;
    board.fiCycleMs += now - board.fiSince;
    sendFs(board);
  }
}

function sendFs(board: EdgeState): void {
  board.fiQ++;
  println(board, `{"fs":{"v":${board.options.feedLimitStep3 === true ? 2 : 1},"e":${board.fiEpoch},"q":${board.fiQ},"c":[0,0,0,0,0,0${board.options.feedLimitStep3 === true ? ",0" : ""}],"ct":${Math.round(board.fiCycleMs)},"cd":0.000}}`);
  if (board.options.feedLimitStep3 === true && board.feedGaps.enabled) println(board, board.feedGaps.frame(board.fiEpoch, board.fiQ));
}

/** `_machine_quiet()` (@cite EN runtime.c:37-52): nothing moving, held, flushing or queued. */
export function machineQuiet(board: EdgeState): boolean {
  return (
    board.cycle === 'off' &&
    board.motionState === 'stop' &&
    board.hold === HOLD.OFF &&
    !board.queueFlushRequested &&
    !board.endHoldRequested &&
    !board.jobKillRequested &&
    board.motion.queue.length === 0 &&
    board.motion.current() === null
  );
}

/** Whole seconds since power-up (`SysTickTimer_getValue() / RT_TICKS_PER_SECOND`, @cite EN runtime.c:90, :182). */
export function uptime(board: EdgeState): number {
  return Math.max(0, Math.floor((boardTime(board) - board.bootAt) / 1000));
}

// ---- status report list (EEPROM)

const TOKEN_NAMES: readonly string[] = Object.keys(T.tokens);

export function storeSrList(board: EdgeState, list: readonly string[]): void {
  board.srList = [...list];
  const ee = board.settings.eeprom;
  for (const k of Object.keys(ee)) if (k.startsWith('__sr')) delete ee[k];
  ee['__srn'] = list.length;
  list.forEach((name, i) => {
    ee[`__sr${i}`] = TOKEN_NAMES.indexOf(name);
  });
}

export function loadSrList(board: EdgeState): void {
  const ee = board.settings.eeprom;
  const n = ee['__srn'];
  if (n === undefined) {
    storeSrList(board, board.options.srList ?? SR_DEFAULTS);
    return;
  }
  const list: string[] = [];
  for (let i = 0; i < n; i++) {
    const name = TOKEN_NAMES[ee[`__sr${i}`] ?? -1];
    if (name !== undefined) list.push(name);
  }
  board.srList = list;
}

/** `sr_set()`: the list is replaced by the keys whose value is true, in order, and persisted (TinyG report.c sr_set; LIM-EN-SR-LIST). */
export function setSrList(board: EdgeState, value: HostPairs, body: Record<string, OutValue>): number {
  // More than NV_STATUS_REPORT_LEN (30) entries: the closest EN status is INPUT_EXCEEDS_MAX_LENGTH.
  if (value.pairs.length > 30) return ST('INPUT_EXCEEDS_MAX_LENGTH');
  const list: string[] = [];
  for (const [k, v] of value.pairs) {
    if (v !== true || token(T, k) === undefined) return ST('UNRECOGNIZED_NAME');
    list.push(k);
  }
  if (list.length === 0) return ST('INVALID_OR_MALFORMED_COMMAND');
  board.device.srListWrites++;
  if (board.ramLine) {
    board.srList = list; // RAM only: the next reset loads the persisted list again
  } else {
    storeSrList(board, list);
    eepromStall(board, 'sr');
  }
  body['sr'] = srValues(board, true);
  return 0;
}

export function queueReportCallback(board: EdgeState): void {
  const qv = board.settings.num('qv');
  if (qv === 0 || board.reportsSuppressed) return;
  const qr = board.motion.available();
  if (qr === board.lastQr) return;
  board.lastQr = qr;
  println(board, serialize({ qr }, relaxedJson(board)));
  board.progress++;
}
