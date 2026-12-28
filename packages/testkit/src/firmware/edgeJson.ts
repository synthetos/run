/** JSON envelope dispatch and GET side effects for the edge-next model. */
import '../marker.ts';
import { ModelGapError } from './common.ts';
import { parseHostJson } from './hostJson.ts';
import { fixed, type OutValue } from './output.ts';
import { token, type TokenInfo } from './table.ts';
import { alarm, clear, shutdown, panic } from './edgeMachine.ts';
import { e060, holdSetting } from './edgeCycle.ts';
import { runtimeRequest } from './edgeRuntime.ts';
import { jsonSet } from './edgeSettings.ts';
import { readValue, groupValues } from './edgeValues.ts';
import { srValues } from './edgeReports.ts';
import { respond, exception, sideEffect } from './edgeOutput.ts';
import { T, ST, scanTid } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

// =====================================================================
// JSON
// =====================================================================

/** `json_parser()` (@cite EN json_parser.c:239-346). @behaviour EN-JSON-PAIRS: every pair executes. */
export function jsonParser(board: EdgeState, line: string): void {
  // @behaviour EN-TID: a top-level unsigned `tid` is echoed at the top level, on errors too (@cite EN json_parser.c:107-157, :947-957)
  const tid = scanTid(line);
  board.currentTid = tid;
  const parsed = parseHostJson(line);
  if (!parsed.ok) {
    respond(board, ST('JSON_SYNTAX_ERROR'), { err: line }, { tid });
    return;
  }
  const body: Record<string, OutValue> = {};
  let status = 0;
  if (parsed.pairs.some(([k]) => k === 'rt')) {
    status = runtimeRequest(board, parsed.pairs.filter(([k]) => k !== 'tid'), body);
    board.currentTid = undefined;
    respond(board, status, body, { tid });
    return;
  }
  let first = true;
  board.ramLine = false;
  for (const [key, value] of parsed.pairs) {
    if (key === 'tid') continue;
    const isFirst = first;
    first = false;
    if (key === 'ram') {
      // RAM-only writes (proposed firmware capability, option `ramWrites`; model limit LIM-EN-RAM-WRITES):
      // `ram:1` as the FIRST pair applies the rest of the line without persisting. Anywhere else, or on a
      // build without it, 100; pairs before it have already run.
      if (board.options.ramWrites === true && isFirst && value === 1) {
        board.ramLine = true;
        body['ram'] = 1;
        continue;
      }
      status = ST('UNRECOGNIZED_NAME');
      break;
    }
    const r = value === null ? jsonGet(board, key, body) : jsonSet(board, key, value, body);
    if (r !== 0) {
      status = r;
      break;
    }
  }
  board.currentTid = undefined;
  board.ramLine = false;
  if (board.motionSyncRequested !== null) {
    // {"gc":"M400"}: an accepted request answers when drained; a failed one now (@cite EN controller.c:576-585)
    if (status === 0) return;
    board.motionSyncRequested = null;
  }
  respond(board, status, body, { tid });
}

function jsonGet(board: EdgeState, key: string, body: Record<string, OutValue>): number {
  const override = board.overrideWire.get(key, body);
  if (override !== undefined) return override;
  const info = token(T, key);
  if (info === undefined) return ST('UNRECOGNIZED_NAME');
  // @behaviour EN-E138: GETs whose getter acts (@cite EN config_app.c:464-505; vendored den.json getters)
  switch (info.get) {
    case 'cm_alrm':
      sideEffect(board, 'alarm', `GET ${key}`);
      alarm(board, ST('ALARM'), 'sent by host');
      return 0;
    case 'cm_shutd':
      sideEffect(board, 'shutdown', `GET ${key}`);
      shutdown(board, ST('SHUTDOWN'), 'sent by host');
      return 0;
    case 'cm_pnic':
      sideEffect(board, 'panic', `GET ${key}`);
      panic(board, ST('PANIC'), 'sent by host');
      return 0;
    case 'cm_clr':
      clear(board);
      body[key] = null;
      return 0;
    case 'st_set_md':
      // @cite EN stepper.c:1609-1621: NULL de-energizes every motor; Z can fall
      board.motorsEnergized = false;
      sideEffect(board, 'motors-deenergized', `GET ${key}`);
      body[key] = null;
      return 0;
    case 'st_set_me':
      board.motorsEnergized = true;
      sideEffect(board, 'motors-energized', `GET ${key}`);
      body[key] = null;
      return 0;
    default: return readReport(board, key, info, body);
  }
}

function readReport(board: EdgeState, key: string, info: TokenInfo, body: Record<string, OutValue>): number {
  switch (info.get) {
    case 'rpt_er':
      sideEffect(board, 'fake-exception', `GET ${key}`);
      return exception(board, ST('GENERIC_EXCEPTION_REPORT'), 'bogus exception report'); // @cite EN report.c:164-167
    case 'hw_get_adc3':
      sideEffect(board, 'adc-conversion', `GET ${key}`);
      body[key] = fixed(0, 0);
      return 0;
    case 'help_config':
    case 'help_boot':
    case 'help_defa':
    case 'help_test':
      sideEffect(board, 'help-text', `GET ${key}`);
      return 0;
    case '_reserved_hold_setting':
      if (e060(board)) { body[key] = holdSetting(board, key); return 0; }
      return ST('FUNCTION_IS_STUBBED'); // @behaviour EN-SPPH-STUB (@cite EN config_app.c:65-69)
    case 'sr_get':
      body[key] = srValues(board, true);
      return 0;
    case 'get_grp':
      body[key] = groupValues(board, key);
      return 0;
    default: {
      const v = readValue(board, key);
      if (v === undefined) throw new ModelGapError(`edge-next GET ${key} (${info.get})`);
      body[key] = v;
      return 0;
    }
  }
}
