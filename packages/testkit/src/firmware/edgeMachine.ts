/** Alarms, hold and flush sequencing for the edge-next model. */
import '../marker.ts';
import { DEFAULT_HOLD_DECEL_MS } from './common.ts';
import { e060, layout3, holdSetting, pauseOutputs, exitHoldState, cycleStart, cycleEnd, spindleReset, coolantOff, outputsInhibited } from './edgeCycle.ts';
import { exception, sideEffect, boardTime } from './edgeOutput.ts';
import { ST, HOLD, FW_BUILD, ALL_AXES_UNHOMED } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

// =====================================================================
// Canonical machine
// =====================================================================

export function interruptedSearch(board: EdgeState): boolean {
  const next = board.motion.queue[1];
  const { build, missingHomeSwitch, lostZLatch } = board.options;
  const missing = missingHomeSwitch === 'z' || lostZLatch ||
    (build?.fb === 450.08 && (missingHomeSwitch === 'x' || missingHomeSwitch === 'y'));
  return board.homingCycle && (build?.fb === 450.07 || build?.fb === 450.08) && !!missing
    && next?.kind === 'command' && next.label === 'homing failed';
}

/** `cm_get_combined_state()` (@cite EN canonical_machine.c:184-220); @behaviour EN-STAT */
export function machineStatus(board: EdgeState): number {
  // @behaviour EN-45005: N99 reports active work, without hiding alarm or program stop.
  if (interruptedSearch(board) && board.hold === HOLD.DECEL_TO_ZERO) return 9;
  if (activeWork(board)) return board.motionState === 'hold' ? 6 : 5;
  switch (board.machine) {
    case 'initializing':
      return 0;
    case 'ready':
      return 1;
    case 'alarm':
      return 2;
    case 'programStop':
      return 3;
    case 'programEnd':
      return 4;
    case 'shutdown':
      return 12;
    case 'panic':
      return 13;
    case 'cycle':
      return cycleStatus(board);
  }
}

function cycleStatus(board: EdgeState): number {
  // @behaviour EN-PROBE-STAT: COMBINED_PROBE while the probe cycle runs, the hold included (@cite EN canonical_machine.c:194-196)
  if (board.cycle === 'probe') return 7;
  // COMBINED_HOMING while a homing cycle runs (model limit LIM-EN-HOMING)
  return board.motionState === 'hold' ? 6 : board.homingCycle ? 9 : 5;
}

/** `cm_is_alarmed()` (@cite EN canonical_machine.c:777-783). */
export function isAlarmed(board: EdgeState): number {
  if (board.machine === 'alarm') return ST('COMMAND_REJECTED_BY_ALARM');
  if (board.machine === 'panic') return ST('COMMAND_REJECTED_BY_PANIC');
  if (board.machine === 'shutdown') return ST('COMMAND_REJECTED_BY_SHUTDOWN');
  return 0;
}

/**
 * `cm_alarm()` (@cite EN canonical_machine.c:842-893). @behaviour EN-ALARM
 * Idle (nothing moving, incl. a dwell): HOLD at once and a stepper reset
 * stops the dwell (E044). Moving: feedhold plus planner flush. Either way
 * the spindle and coolant go off immediately (E019) and host input is kept
 * to be rejected line by line (E145).
 */
export function alarm(board: EdgeState, status: number, msg: string): void {
  if (board.machine === 'alarm' || board.machine === 'panic' || board.machine === 'shutdown') return;
  board.machine = 'alarm';
  board.homingCycle = false;
  const now = boardTime(board);
  board.motion.advance(now);
  const idle = board.motionState === 'stop' && board.hold === HOLD.OFF;
  if (idle) {
    const segmentInFlight = board.motion.executingMove();
    board.motionState = 'hold';
    board.hold = HOLD.HOLD;
    if (!segmentInFlight) board.motion.halt(now);
    board.queueFlushRequested = true;
  } else {
    requestFeedhold(board);
    requestPlannerFlush(board);
  }
  board.holdOutputs.clear();
  spindleReset(board);
  coolantOff(board);
  exception(board, status, msg);
  board.progress++;
}

/** `cm_clear()` (@cite EN canonical_machine.c:742-771). */
export function clear(board: EdgeState): void {
  if (board.machine === 'alarm') {
    board.machine = 'programStop';
    const drained = board.motion.queue.length === 0 && board.motion.runtimeIdle();
    if (drained) {
      if (board.hold !== HOLD.OFF) {
        board.endHoldRequested = false;
        exitHoldState(board);
      }
      cycleEnd(board);
    }
    sideEffect(board, 'alarm-cleared', 'clear');
  } else if (board.machine === 'shutdown') {
    // @behaviour EN-SHUTDOWN: {clear} exits SHUTDOWN (E045)
    board.machine = 'ready';
    sideEffect(board, 'alarm-cleared', 'clear');
  }
}

/** `cm_shutdown()` (@cite EN canonical_machine.c:912-930). */
export function shutdown(board: EdgeState, status: number, msg: string): void {
  if (board.machine === 'shutdown' || board.machine === 'panic') return;
  haltMotion(board);
  board.holdOutputs.clear();
  spindleReset(board);
  coolantOff(board);
  queueFlush(board);
  board.homed = ALL_AXES_UNHOMED();
  board.completedHome = false;
  board.machine = 'shutdown';
  exception(board, status, msg);
}

/** `cm_panic()` (@cite EN canonical_machine.c:950-961). @behaviour EN-PANIC: only ^X leaves it. */
export function panic(board: EdgeState, status: number, msg: string): void {
  if (board.machine === 'panic') return;
  haltMotion(board);
  board.holdOutputs.clear();
  spindleReset(board);
  coolantOff(board);
  queueFlush(board);
  board.machine = 'panic';
  exception(board, status, msg);
}

/** `cm_halt_motion()` (@cite EN canonical_machine.c:801-808). */
function haltMotion(board: EdgeState): void {
  board.homingCycle = false;
  board.motion.halt(boardTime(board));
  board.cycle = 'off';
  board.motionState = 'stop';
  board.hold = HOLD.OFF;
}

/**
 * @behaviour EN-RT-FEEDHOLD: `cm_request_feedhold()` honours `!` while moving;
 * during the 50 ms startup delay it holds at once
 * (@cite EN canonical_machine.c:1869-1900; planner.c:456-472). A running
 * dwell holds at once from 450.02, and its timer keeps running.
 */
export function requestFeedhold(board: EdgeState): void {
  if (e060(board) && board.hold === HOLD.HOLD) {
    board.endHoldRequested = false;
    pauseOutputs(board); // a second ! cancels spin-up too
  }
  if (board.hold === HOLD.OFF && (board.options.build?.fb ?? FW_BUILD) >= 450.02 && board.motion.executingDwell()) {
    board.dwellHeld = true;
    if (isAlarmed(board) === 0) cycleStart(board); // a lone dwell may have already freed its planner slot
    board.motionState = 'hold';
    board.hold = HOLD.HOLD;
    board.progress++;
    return;
  }
  if (board.startupPending) {
    board.startupPending = false;
    board.motionState = 'hold';
    board.hold = HOLD.HOLD;
    board.progress++;
    return;
  }
  if (board.hold === HOLD.OFF && board.motionState !== 'stop') {
    board.hold = HOLD.REQUESTED;
    board.progress++;
  }
}

export function requestEndHold(board: EdgeState): void {
  if (board.hold !== HOLD.OFF) board.endHoldRequested = true; // @cite EN canonical_machine.c:1902-1907
}

/** `cm_request_queue_flush()` (@cite EN canonical_machine.c:1909-1924). */
export function requestQueueFlush(board: EdgeState): void {
  requestPlannerFlush(board);
  if (board.queueFlushRequested) {
    board.queueFlushInput = true;
    sideEffect(board, 'queue-flush', '%');
  }
}

function requestPlannerFlush(board: EdgeState): void {
  if (board.hold !== HOLD.OFF && !board.queueFlushRequested) board.queueFlushRequested = true;
}

/** `cm_feedhold_sequencing_callback()` (@cite EN canonical_machine.c:1995-2019). */
export function feedholdSequencing(board: EdgeState, now: number): void {
  if (board.jobKillRequested) {
    board.jobKillRequested = false;
    // @behaviour EN-RT-KILL: ^D is ALARM 207 (@cite EN canonical_machine.c:1997-2005)
    board.overrides.reset();
    alarm(board, ST('KILL_JOB'), 'job kill');
  }
  if (board.hold === HOLD.REQUESTED || board.hold === HOLD.SYNC) startHold(board, now);
  if (e060(board) && board.hold === HOLD.HOLD && !board.endHoldRequested && !board.homingCycle && !board.probe.inCycle()) pauseOutputs(board);
  if (board.queueFlushRequested) runRequestedQueueFlush(board, now);
  serviceInputFlush(board);
  if (board.endHoldRequested && !board.queueFlushRequested) endHold(board, now);
}

/** `cm_start_hold()` (@cite EN canonical_machine.c:2027-2049). */
function startHold(board: EdgeState, now: number): void {
  const runnable = board.motion.queue.length > 0;
  if (board.hold === HOLD.REQUESTED && runnable) {
    board.motionState = 'hold';
    board.hold = HOLD.SYNC;
    const how = board.motion.startHold(now, board.options.holdDecelMs ?? DEFAULT_HOLD_DECEL_MS);
    if (how === 'decel') board.hold = HOLD.DECEL_TO_ZERO;
    else if (how === 'idle') board.hold = HOLD.HOLD;
    board.progress++;
  } else if (!runnable && board.motion.runtimeIdle()) {
    board.motionState = 'hold';
    board.hold = HOLD.HOLD;
    board.progress++;
  }
}

/** `_run_requested_queue_flush()` (@cite EN canonical_machine.c:1966-1981). */
function runRequestedQueueFlush(board: EdgeState, now: number): void {
  // EN >=450.02 cancels a held dwell timer when flushing, before testing runtime idle.
  if ((board.options.build?.fb ?? FW_BUILD) >= 450.02 && board.motion.executingDwell() && board.hold === HOLD.HOLD) board.motion.halt(now);
  if (!board.motion.runtimeIdle() || (board.hold !== HOLD.OFF && board.hold !== HOLD.REQUESTED && board.hold !== HOLD.HOLD)) return;
  if (board.queueFlushInput) {
    board.queueFlushInput = false;
    board.queueFlushInputDue = true;
  }
  serviceInputFlush(board);
  queueFlush(board, now);
  if (board.hold === HOLD.REQUESTED) {
    board.hold = HOLD.OFF;
    board.endHoldRequested = false;
  }
}

/** `cm_queue_flush()` (@cite EN canonical_machine.c:2127-2165). */
function queueFlush(board: EdgeState, now = boardTime(board)): void {
  if (!board.motion.runtimeIdle()) return;
  board.feedGaps.setJob(0, now);
  // E060: a flush cancels saved outputs and any spin-up; homing housekeeping preserves live outputs.
  if (e060(board) && !(board.homingCycle && !outputsInhibited(board) && !board.holdOutputs.captured)) {
    spindleReset(board);
    coolantOff(board);
  }
  board.holdOutputs.clear();
  board.motion.flush(now);
  // A flushed homing cycle ends: axes not yet homed stay unhomed (model limit LIM-EN-HOMING).
  board.homingCycle = false;
  board.startupPending = false; // mp_init_buffers() (@cite EN planner.c:400-401)
  board.motionState = 'stop'; // mp_flush_planner() (@cite EN planner.c:154-160)
  board.gm.position = board.motion.position(now);
  if (board.hold === HOLD.HOLD) endHold(board, now);
  if (board.queueFlushInput) {
    board.queueFlushInput = false;
    board.queueFlushInputDue = true;
  }
  board.queueFlushRequested = false;
  board.progress++;
}

/** `_service_input_flush()`: drop the host input that came before the `%` (E146, @cite EN xio/xio_usb.c:375-402). */
function serviceInputFlush(board: EdgeState): void {
  if (!board.queueFlushInputDue) return;
  board.queueFlushInputDue = false;
  if (board.flushMarked) board.ring.dropThrough(board.flushMark);
  else board.ring.clear();
  board.flushMarked = false;
  board.firstAfterFlush = board.pool.some(line => line.state === 'fragment');
  board.pool = [];
  board.filling = false;
  board.charHeld = null;
  board.partial = '';
  board.partialOverflow = false;
  board.lineDamaged = false;
  board.gapReport = false;
  board.rxLost = false;
  board.lostOpen = false;
  board.progress++;
}

/** `cm_end_hold()` (@cite EN canonical_machine.c:2051-2082). */
function endHold(board: EdgeState, now: number): void {
  if (board.hold !== HOLD.HOLD) return;
  if (e060(board) && !board.homingCycle && !board.probe.inCycle()) {
    if (!board.holdOutputs.captured) pauseOutputs(board);
    const result = board.holdOutputs.resume({ spindle: board.spindle, mist: board.mist, flood: board.flood }, now, holdSetting(board, 'spde'));
    board.spindle = result.outputs.spindle;
    board.mist = result.outputs.mist;
    board.flood = result.outputs.flood;
    if (!result.ready) return;
  }
  board.programPaused = false;
  board.endHoldRequested = false;
  board.motion.resume(now);
  exitHoldState(board);
  if (board.machine === 'alarm') {
    // nothing: outputs stay off
  } else if (board.motionState === 'stop') {
    cycleEnd(board);
  } else {
    cycleStart(board);
  }
  board.progress++;
}

function activeWork(board: EdgeState): boolean {
  return layout3(board) && !board.programPaused && ['ready', 'programStop', 'programEnd'].includes(board.machine) && (!board.motion.runtimeIdle() || board.motion.queue.length > 0);
}
