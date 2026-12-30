/** JSON and configuration for the 440.21 model. */
import '../marker.ts';
import { ModelGapError } from './common.ts';
import { parseHostJson, type HostPairs, type HostValue } from './hostJson.ts';
import { axisModeTooLarge } from './canonical.ts';
import { fixed, type OutObject, type OutValue } from './output.ts';
import { groupMembers, token, type TokenInfo } from './table.ts';
import { clear } from './tgMachine.ts';
import { gcodeParser } from './tgGcode.ts';
import { readValue, srValues } from './tgReports.ts';
import { boardClock, respond, exception, sideEffect, transmit } from './tgOutput.ts';
import { T, ST } from './tgDefinitions.ts';
import type { TgState } from './tgState.ts';

// ---------------------------------------------------------------- JSON

/**
 * G-code in JSON mode is run as `{"gc":"%.244s"}` (@cite TG controller.c:277-282).
 * @behaviour TG-GC-WRAP-QUOTE: the wrapped string ends at the line's first double quote
 * (`strchr`, @cite TG json_parser.c:274-277) and the rest up to the next `}` is skipped without
 * an error (@cite TG json_parser.c:305-311), so only the text before that quote runs as G-code.
 */
export function runGcodeAsJson(board: TgState, line: string): void {
  const wrapped = line.slice(0, 244);
  const quote = wrapped.indexOf('"');
  const status = gcodeParser(board, quote < 0 ? wrapped : wrapped.slice(0, quote));
  respond(board, status, {});
}

/**
 * `_json_parser_kernal()` (@cite TG json_parser.c:97-145).
 * @behaviour TG-JSON-FIRST-PAIR: only the first pair executes (EN-HIL
 * test_identity.py:45-48); there is no `tid` token.
 */
export function jsonParser(board: TgState, line: string): void {
  const parsed = parseHostJson(line);
  if (!parsed.ok || parsed.pairs.length === 0) {
    respond(board, ST('JSON_SYNTAX_ERROR'), { err: line });
    return;
  }
  // Every pair is parsed and its token validated first (@cite TG json_parser.c:107-132) ...
  if (parsed.pairs.some(([k]) => token(T, k) === undefined)) {
    unrecognized(board, parsed);
    return;
  }
  const [key, value] = parsed.pairs[0] as readonly [string, HostValue];
  const body: Record<string, OutValue> = {};
  let status = 0;
  // ... but only the first executes (@cite TG json_parser.c:134-144)
  if (value === null) status = getToken(board, key, body);
  else if (board.machine === 'alarm') status = ST('MACHINE_ALARMED');
  else status = setToken(board, key, value, body);
  // 440.20/boot-check.txt: application reset cuts off the JSON answer.
  // 440.21 uses the same reset handler. Exercise an interrupted reply
  // there too, without assigning it the captured 440.20 framing byte.
  if (key === 'boot' && value !== null && status === 0) {
    transmit(board, board.build === 440.20 ? [0x7b, 0xff] : [0x7b]);
    return;
  }
  // The rest are serialized as parsed: a GET pair echoes null (EN-HIL test_identity.py:45-48)
  for (const [k, v] of parsed.pairs.slice(1)) body[k] = v === null ? null : typeof v === 'object' ? null : v;
  respond(board, status, body);
}

// run-connect-440.20.txt: a missing capability echoes the GET.
function unrecognized(board: TgState, parsed: HostPairs): void {
  const first = parsed.pairs[0];
  const echo = board.build === 440.20 && parsed.pairs.length === 1 && first?.[1] === null;
  respond(board, ST('UNRECOGNIZED_NAME'), echo ? { [first[0]]: null } : {});
}

function getToken(board: TgState, key: string, body: Record<string, OutValue>): number {
  const info = token(T, key);
  if (info === undefined) return ST('UNRECOGNIZED_NAME');
  switch (info.get) {
    case 'st_set_md':
      // @behaviour TG-E138: GET md de-energizes the motors (@cite TG config_app.c:468-469)
      board.motorsEnergized = false;
      sideEffect(board, 'motors-deenergized', `GET ${key}`);
      body[key] = null;
      return 0;
    case 'st_set_me':
      board.motorsEnergized = true;
      sideEffect(board, 'motors-energized', `GET ${key}`);
      body[key] = null;
      return 0;
    case 'cm_clear':
      clear(board);
      body[key] = null;
      return 0;
    case 'rpt_er':
      sideEffect(board, 'fake-exception', `GET ${key}`);
      exception(board, ST('GENERIC_EXCEPTION_REPORT')); // @cite TG report.c:74-77
      return ST('GENERIC_EXCEPTION_REPORT');
    case 'help_config':
    case 'help_boot_loader':
    case 'help_defa':
    case 'help_test':
      sideEffect(board, 'help-text', `GET ${key}`);
      return 0;
    case 'sr_get':
      body[key] = srValues(board, true);
      return 0;
    case 'get_grp': {
      const out = groupValues(board, key);
      body[key] = out;
      return 0;
    }
    default: {
      const v = readValue(board, key);
      if (v === undefined) throw new ModelGapError(`440.21 GET ${key} (${info.get})`);
      body[key] = v;
      return 0;
    }
  }
}

function setToken(board: TgState, key: string, value: HostValue, body: Record<string, OutValue>): number {
  const info = token(T, key);
  if (info === undefined) return ST('UNRECOGNIZED_NAME');
  if (info.set === 'gc_run_gc') return typeof value === 'string' ? gcodeParser(board, value) : ST('UNSUPPORTED_TYPE');
  if (typeof value === 'object' && value !== null) throw new ModelGapError(`440.21 group SET ${key}`);
  if (info.set === 'set_nul') return ST('PARAMETER_IS_READ_ONLY');
  if (info.set === 'st_set_md' || info.set === 'st_set_me' || info.set === 'cm_clear') {
    if (info.set === 'cm_clear') clear(board);
    else board.motorsEnergized = info.set === 'st_set_me';
    return 0;
  }
  if (info.set === 'hw_run_boot' && board.options.onBootRequest) {
    // Stock 440.20 config_app.c:201, hardware.c:182-221. The delay is simulated.
    boardClock(board).setTimeout(board.options.onBootRequest, 5);
    return 0;
  }
  if (['set_baud', 'hw_run_boot', 'set_defaults', 'run_test', 'cm_run_qf', 'cm_run_home', 'sr_set'].includes(info.set)) {
    throw new ModelGapError(`440.21 SET ${key} (${info.set})`);
  }
  return setNumber(board, { key, info, value }, body);
}

interface SettingWrite { key: string; info: TokenInfo; value: HostValue }

function setNumber(board: TgState, { key, info, value }: SettingWrite, body: Record<string, OutValue>): number {
  const n = typeof value === 'number' ? value : typeof value === 'boolean' ? (value ? 1 : 0) : NaN;
  if (Number.isNaN(n)) return ST('UNSUPPORTED_TYPE');
  if (info.set === 'cm_set_am') {
    // Linear axes accept up to AXIS_INHIBITED, rotary up to AXIS_RADIUS (@cite TG canonical_machine.c:1723-1732)
    if (axisModeTooLarge(key, n)) return ST('INPUT_EXCEEDS_MAX_VALUE');
    if (!Number.isInteger(n) || n < 0) throw new ModelGapError(`440.21 SET ${key}=${n} (set_ui8 conversion)`);
  }
  board.settings.setRam(key, n);
  body[key] = fixed(n, info.precision);
  if (info.persist) {
    // @behaviour TG-SETTINGS-GATE: refused with an `er` 9 while moving; the response itself is still OK because
    // `nv_persist()`'s status is ignored (@cite TG persistence.c:87-90; json_parser.c:141-142)
    if (board.cycle !== 'off') exception(board, ST('FILE_NOT_OPEN'));
    else board.settings.persist(key);
  }
  return 0;
}

function groupValues(board: TgState, key: string): OutObject {
  const out: Record<string, OutValue> = {};
  for (const name of groupMembers(T, key)) {
    const v = readValue(board, name);
    if (v !== undefined) out[key !== 'sys' && name.startsWith(key) ? name.slice(key.length) : name] = v;
  }
  return out;
}
