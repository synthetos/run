/** Cycle and output transitions for the edge-next model. */
import '../marker.ts';
import { boardClock } from './edgeOutput.ts';
import { HOLD, FW_BUILD } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

export function e060(board: EdgeState): boolean { const fb = board.options.build?.fb ?? FW_BUILD; return fb >= 450.04 && fb < 450.05; }
export function layout3(board: EdgeState): boolean { return (board.options.build?.fb ?? FW_BUILD) >= 450.05; }
export function holdSetting(board: EdgeState, key: string): number {
  const value = board.settings.get(key);
  return typeof value === 'number' ? value : key === 'coph' ? 0 : 1;
}
/** @behaviour EN-HOLD-OUTPUTS */
export function pauseOutputs(board: EdgeState): void {
  const out = board.holdOutputs.pause({ spindle: board.spindle, mist: board.mist, flood: board.flood }, holdSetting(board, 'spph') === 1, holdSetting(board, 'coph') === 1);
  board.spindle = out.spindle;
  board.mist = out.mist;
  board.flood = out.flood;
}

/** `mp_exit_hold_state()` (@cite EN plan_exec.c:401-411). */
export function exitHoldState(board: EdgeState): void {
  board.hold = HOLD.OFF;
  board.dwellHeld = false;
  board.motionState = board.motion.queue.length > 0 ? 'run' : 'stop';
}

/** `cm_cycle_start()` (@cite EN canonical_machine.c:2237-2253). */
export function cycleStart(board: EdgeState): void {
  if (board.programPaused) return;
  board.machine = 'cycle';
  if (board.cycle === 'off') {
    board.cycle = 'machining';
    board.runtimeOffset = null;
  }
  energizeMotors(board);
}

/**
 * `cm_cycle_end()` (@cite EN canonical_machine.c:2255-2271). No alarm guard:
 * a cycle that ends while ALARM is set finalizes to PROGRAM_STOP
 * (@behaviour EN-CYCLE-END-ALARM).
 */
export function cycleEnd(board: EdgeState): void {
  if (board.programPaused) return;
  if (board.cycle !== 'off') programFinalize(board, 'programStop');
}

/** `_exec_program_finalize()` (@cite EN canonical_machine.c:2219-2235). */
export function programFinalize(board: EdgeState, state: 'programStop' | 'programEnd'): void {
  board.holdOutputs.clear();
  board.machine = state;
  board.motionState = 'stop';
  if (board.cycle === 'machining') board.cycle = 'off';
  board.hold = HOLD.OFF;
  board.dwellHeld = false;
  board.endHoldRequested = false;
  scheduleMotorTimeout(board);
}

export function spindleReset(board: EdgeState): void {
  board.spindle = 'off'; // spindle_reset(): immediate, S kept
}

/**
 * `sps`: the S times the override in effect, after the p1csl..p1csh (CW) or p1wsl..p1wsh (CCW) clamp, 0 while off
 * (@cite EN spindle.c:182-208, `_spindle_duty` and `_spindle_update`). The model applies S at parse time, not queued (LIM-EN-REPIN).
 */
export function spindleSpeedInUse(board: EdgeState): number {
  if (board.spindle === 'off') return 0;
  const [lo, hi] = board.spindle === 'cw' ? ['p1csl', 'p1csh'] : ['p1wsl', 'p1wsh'];
  const l = board.settings.get(lo);
  const h = board.settings.get(hi);
  let speed = board.gm.spindleSpeed * (board.overrides.read('ssc', true, false) ?? 1);
  if (typeof l === 'number' && speed < l) speed = l;
  if (typeof h === 'number' && speed > h) speed = h;
  return speed;
}

export function coolantOff(board: EdgeState): void {
  board.mist = false;
  board.flood = false;
}

/** `cm_outputs_inhibited()` (@cite EN canonical_machine.c:1676-1681). @behaviour EN-OUTPUTS-INHIBITED */
export function outputsInhibited(board: EdgeState): boolean {
  return board.machine === 'alarm' || board.machine === 'shutdown' || board.machine === 'panic';
}

export function energizeMotors(board: EdgeState): void {
  board.motorsEnergized = true;
  if (board.motorOffTimer !== undefined) boardClock(board).clearTimeout(board.motorOffTimer);
  board.motorOffTimer = undefined;
}

/** Motors idle off `mt` seconds after the cycle (model of st_motor_power_callback, powered-in-cycle mode). */
function scheduleMotorTimeout(board: EdgeState): void {
  if (board.motorOffTimer !== undefined) boardClock(board).clearTimeout(board.motorOffTimer);
  board.motorOffTimer = boardClock(board).setTimeout(() => {
    board.motorOffTimer = undefined;
    if (board.cycle === 'off') board.motorsEnergized = false;
  }, board.settings.num('mt') * 1000);
}
