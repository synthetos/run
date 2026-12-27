/** JSON SET dispatch and persistence for the edge-next model. */
import '../marker.ts';
import { ModelGapError } from './common.ts';
import type { HostValue } from './hostJson.ts';
import { axisModeTooLarge } from './canonical.ts';
import { fixed, type OutValue } from './output.ts';
import { token, type TokenInfo } from './table.ts';
import { isAlarmed, alarm, clear, shutdown, panic } from './edgeMachine.ts';
import { e060 } from './edgeCycle.ts';
import { gcodeParser } from './edgeGcode.ts';
import { setSrList } from './edgeReports.ts';
import { exception, eepromStall, sideEffect, boardClock } from './edgeOutput.ts';
import { T, ST, HOLD, FW_BUILD, echo } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

export function jsonSet(board: EdgeState, key: string, value: HostValue, body: Record<string, OutValue>): number {
  const override = board.overrideWire.set(key, value, body);
  if (override !== undefined) return override;
  const info = token(T, key);
  if (info === undefined) return ST('UNRECOGNIZED_NAME');
  // @behaviour EN-SET-ALARMED: SETs are rejected while alarmed; GETs stay available (@cite EN json_parser.c:335-339)
  const alarmed = isAlarmed(board);
  if (alarmed !== 0) {
    body[key] = echo(value);
    return alarmed;
  }
  if (info.set === 'gc_run_gc') {
    if (typeof value !== 'string') return ST('VALUE_TYPE_ERROR');
    const status = gcodeParser(board, value);
    // The gc echo is NV_TYPE_GCODE: dropped below jv=5 on success AND on error (@cite EN json_parser.c:916-930).
    if (board.settings.num('jv') >= 5) body[key] = value;
    return status;
  }
  return applySetting(board, { key, info, value }, body);
}

interface SettingWrite {
  key: string;
  info: TokenInfo;
  value: HostValue;
}

function applySetting(board: EdgeState, write: SettingWrite, body: Record<string, OutValue>): number {
  const { info, key, value } = write;
  // @behaviour EN-DWELL-IDLE: persisted SETs refuse before changing RAM while the timer runs.
  if ((board.options.build?.fb ?? FW_BUILD) >= 450.02 && (info.persist || info.set === 'sr_set' || info.set === 'srs_set') &&
      (board.cycle !== 'off' || board.motion.queue.length > 0 || !board.motion.runtimeIdle())) return 117;
  if (key === 'sr' && typeof value === 'object' && value !== null) return setSrList(board, value, body);
  if (typeof value === 'object' && value !== null) throw new ModelGapError(`edge-next group SET ${key}`);
  return setCommand(board, write, body);
}

function setCommand(board: EdgeState, write: SettingWrite, body: Record<string, OutValue>): number {
  const { info, key, value } = write;
  switch (info.set) {
    case 'set_nul':
      body[key] = echo(value);
      return ST('PARAMETER_IS_READ_ONLY');
    case 'set_not':
      return 0;
    case 'cm_clr':
      clear(board);
      return 0;
    case 'st_set_md':
      board.motorsEnergized = false;
      sideEffect(board, 'motors-deenergized', `SET ${key}`);
      return 0;
    case 'st_set_me':
      board.motorsEnergized = true;
      sideEffect(board, 'motors-energized', `SET ${key}`);
      return 0;
    case 'cm_alrm':
      alarm(board, ST('ALARM'), 'sent by host');
      return 0;
    case 'cm_shutd':
      shutdown(board, ST('SHUTDOWN'), 'sent by host');
      return 0;
    case 'cm_pnic':
      panic(board, ST('PANIC'), 'sent by host');
      return 0;
    case '_reserved_hold_setting': {
      return setHoldSetting(board, key, value, body);
    }
    case 'hw_run_boot': {
      // `hw_request_bootloader()`: the answer goes out, then the main loop resets the chip with the software
      // reset flag set, which xboot reads as "stay 60 s" (@cite EN hardware.c:155-162; XB src/xboot.c:236-246).
      const request = board.options.onBootRequest;
      if (request === undefined) throw new ModelGapError(`edge-next SET ${key} (${info.set})`);
      boardClock(board).setTimeout(() => request(), 5);
      return 0;
    }
    default: return setNumeric(board, write, body);
  }
}

function setNumeric(board: EdgeState, write: SettingWrite, body: Record<string, OutValue>): number {
  const { info, key, value } = write;
  switch (info.set) {
    case 'set_baud':
    case 'set_defaults':
    case 'run_test':
    case 'cm_run_qf':
    case 'cm_run_home':
    case 'sr_set':
    case 'srs_set':
      throw new ModelGapError(`edge-next SET ${key} (${info.set})`);
    default:
      break;
  }
  const n = typeof value === 'number' ? value : typeof value === 'boolean' ? (value ? 1 : 0) : NaN;
  if (Number.isNaN(n)) return ST('VALUE_TYPE_ERROR');
  return validateAndStore(board, write, body, n);
}

function validateAndStore(board: EdgeState, write: SettingWrite, body: Record<string, OutValue>, n: number): number {
  const { info, key, value } = write;
  if (info.set === 'cm_set_am') {
    // Linear axes accept up to AXIS_INHIBITED, rotary up to AXIS_RADIUS (@cite EN canonical_machine.c:2756-2770)
    if (axisModeTooLarge(key, n)) {
      body[key] = echo(value);
      return ST('INPUT_EXCEEDS_MAX_VALUE');
    }
    if (!Number.isInteger(n) || n < 0) throw new ModelGapError(`edge-next SET ${key}=${n} (set_ui8 conversion)`);
  }
  const limit = { set_01: 1, set_012: 2, set_0123: 3, json_set_jv: 5, spindle_set_polarity: 1 }[info.set];
  if (limit !== undefined && n > limit) {
    body[key] = echo(value);
    return ST('INPUT_VALUE_RANGE_ERROR');
  }
  if (info.set === 'spindle_set_polarity') {
    // Refused unless the spindle is off and the planner idle (@cite EN spindle.c:62-81)
    const busy = board.spindle !== 'off' || board.motion.queue.length > 0 || !board.motion.runtimeIdle();
    if (busy) {
      body[key] = echo(value);
      return ST('COMMAND_NOT_ACCEPTED');
    }
  }
  return storeValue(board, write, body, n);
}

function storeValue(board: EdgeState, write: SettingWrite, body: Record<string, OutValue>, n: number): number {
  const { info, key } = write;
  let stored = n;
  if (info.set === 'sr_set_si') stored = Math.max(n, 100); // STATUS_REPORT_MIN_MS (@cite EN settings/settings_default.h:80)
  if (info.set === 'set_flu' && board.gm.units === 'in') stored = n * 25.4; // @cite EN config_app.c:840-850
  board.settings.setRam(key, stored);
  body[key] = fixed(stored, info.precision);
  // @behaviour EN-SETTINGS-GATE: the RAM value is set, then persisting refuses while a cycle runs: 106 plus an `er`
  // (@cite EN json_parser.c:339-342; persistence.c:88-92)
  if (info.persist && !board.ramLine) {
    if (board.cycle !== 'off') return exception(board, ST('COMMAND_NOT_ACCEPTED'), "Can't save when moving");
    if (board.settings.persist(key)) eepromStall(board, key);
  }
  return 0;
}

function setHoldSetting(board: EdgeState, key: string, value: HostValue, body: Record<string, OutValue>): number {
  if (!e060(board)) return ST('FUNCTION_IS_STUBBED');
  if (board.cycle !== 'off' || board.hold !== HOLD.OFF || !board.motion.runtimeIdle() || board.motion.queue.length > 0) return 117;
  if (typeof value !== 'number' || !Number.isFinite(value)) return ST('VALUE_TYPE_ERROR');
  if (key === 'spde' ? value < 0 || value > 3600 : value !== 0 && value !== 1) return ST('INPUT_VALUE_RANGE_ERROR');
  board.settings.setRam(key, value);
  board.settings.eeprom[key] = value;
  body[key] = value;
  return 0;
}
