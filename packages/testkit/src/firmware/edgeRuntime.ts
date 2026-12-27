/** Runtime configuration for the edge-next model. */
import '../marker.ts';
import { heartbeatValue } from './overrideWire.ts';
import type { HostValue } from './hostJson.ts';
import type { OutValue } from './output.ts';
import { machineQuiet, uptime } from './edgeReports.ts';
import { boardTime } from './edgeOutput.ts';
import { ST, RT_HB_MAX } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

/**
 * The rt family (model limit LIM-EN-RT-HB): only as the single pair of a line (a pure envelope).
 * `{"rt":null}` reads hb, qt and up (seconds since power-up, @cite EN runtime.c:179-185); `{"rt":{"hb":N}}`
 * sets the RAM heartbeat interval in whole seconds, 0 off, at most RT_HB_MAX 60 (@cite EN runtime.h:6, :15).
 * An integer above 60 is 110 INPUT_VALUE_RANGE_ERROR and changes nothing, never clamped (@cite EN
 * runtime.c:107-118; error.h:202); a negative is 110 in the number parser (@cite EN util.c:224). A
 * non-integer (1.5, a string) is modelled as 110 too, as the firmware maintainer stated (2026-11-02); read at
 * a7489b79 the typesafe parser looks to answer 116 VALUE_TYPE_ERROR for those before rt_set_hb runs
 * (@cite EN json_parser.c:678-684; util.c:270), unverified on hardware (the HIL suite only asserts non-zero),
 * see LIM-EN-RT-HB. Setting it restarts the interval (runtime.c:115).
 * A build without it (option `rt: false`) answers 100 (UNRECOGNIZED_NAME).
 */
export function runtimeRequest(board: EdgeState, pairs: readonly (readonly [string, HostValue])[], body: Record<string, OutValue>): number {
  if (board.options.rt === false || pairs.length !== 1) return ST('UNRECOGNIZED_NAME');
  const value = (pairs[0] as readonly [string, HostValue])[1];
  if (value === null) {
    body['rt'] = { hb: board.hbS, qt: '', up: uptime(board), ...(board.options.feedLimit === true ? { fi: board.fi, fs: board.fiEpoch === 0 ? null : board.fiQ + 1 } : {}), ...((board.options.jobFlag === true || board.options.feedLimitStep3 === true) ? { job: board.feedGaps.job } : {}), ...(board.options.feedLimitStep3 === true ? { fg: Number(board.feedGaps.enabled) } : {}) };
    return 0;
  }
  if (typeof value !== 'object') return ST('VALUE_TYPE_ERROR');
  const set: Record<string, OutValue> = {};
  for (const [k, v] of value.pairs) {
    const override = board.overrideWire.runtime(k, v, set);
    if (override !== undefined) { if (override !== 0) return override; continue; }
    const status = applyRuntime(board, k, v, set);
    if (status !== 0) return status;
  }
  body['rt'] = set;
  return 0;
}

function setIntervalSeconds(board: EdgeState, k: string, v: HostValue, set: Record<string, OutValue>): number {
  // rt_set_fi (@cite EN runtime.c:499-545): 0 stops; above 60 clamped; off to on only at quiescence (106).
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return ST('INPUT_VALUE_RANGE_ERROR');
  const fi = Math.min(60, v);
  if (fi !== 0 && board.fi === 0) {
    if (!machineQuiet(board) || board.pool.some((l) => l.state === 'full' && l.kind === 'data')) return ST('COMMAND_NOT_ACCEPTED');
    board.fiEpoch++;
    board.feedGaps.window(boardTime(board));
    board.fiQ = 0;
    board.fiCycleMs = 0;
    board.fiRunning = false;
  }
  board.fi = fi;
  set[k] = fi;
  return 0;
}

function setRuntimeFlag(board: EdgeState, k: string, v: HostValue, set: Record<string, OutValue>): number {
  if (k === 'fg' && board.options.feedLimitStep3 === true) {
    if (v !== 0 && v !== 1) return ST('INPUT_VALUE_RANGE_ERROR');
    board.feedGaps.enabled = v === 1;
    set[k] = v;
    return 0;
  }
  if (k === 'job' && (board.options.jobFlag === true || board.options.feedLimitStep3 === true)) {
    if (v !== 0 && v !== 1) return ST('INPUT_VALUE_RANGE_ERROR');
    board.feedGaps.setJob(v, boardTime(board));
    set[k] = v;
    return 0;
  }
  if (k !== 'hb') return ST('UNRECOGNIZED_NAME');
  const seconds = heartbeatValue(v, RT_HB_MAX);
  if (seconds === null) return ST('INPUT_VALUE_RANGE_ERROR');
  board.hbS = seconds;
  board.hbQuietSince = boardTime(board);
  set[k] = seconds;
  return 0;
}

function applyRuntime(board: EdgeState, k: string, v: HostValue, set: Record<string, OutValue>): number {
  // `unsaved`: the RAM-write capability probe (option `ramWrites`); 100 on a build without it.
  if (k === 'unsaved' && v === null && board.options.ramWrites === true) {
    set[k] = 0;
    return 0;
  }
  if (k === 'fi' && board.options.feedLimit === true) {
    return setIntervalSeconds(board, k, v, set);
  }
  return setRuntimeFlag(board, k, v, set);
}
