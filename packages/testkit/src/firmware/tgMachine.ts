/** Canonical machine and hold sequencing for the 440.21 model. */
import '../marker.ts';
import { DEFAULT_HOLD_DECEL_MS } from './common.ts';
import { AXIS_INHIBITED } from './canonical.ts';
import { AXES, Motion, type Block } from './motion.ts';
import { serialize } from './output.ts';
import { exception, println, boardTime } from './tgOutput.ts';
import { RX_BUFFER_SIZE, PLANNER_POOL, HOLD, type MachineState, unhomed } from './tgDefinitions.ts';
import type { TgState } from './tgState.ts';

// ---------------------------------------------------------------- canonical machine

/** `cm_get_combined_state()` (@cite TG canonical_machine.c:150-163): note the stale value with motion stopped in a cycle (@behaviour TG-STAT). */
export function machineStatus(board: TgState): number {
  const machineCode: Record<MachineState, number> = { initializing: 0, ready: 1, alarm: 2, programStop: 3, programEnd: 4, cycle: 5, shutdown: 11 };
  if (board.cycle === 'off') board.combined = machineCode[board.machine];
  else if (board.motionState === 'run') board.combined = 5;
  else if (board.motionState === 'hold') board.combined = 6;
  if (board.machine === 'shutdown') board.combined = 11;
  return board.combined;
}

/**
 * @behaviour TG-SOFT-ALARM: `cm_soft_alarm()` only reports and sets ALARM;
 * queued moves and the spindle keep running (@cite TG canonical_machine.c:583-588).
 */
export function softAlarm(board: TgState, status: number): number {
  exception(board, status);
  board.machine = 'alarm';
  return status;
}

/**
 * `cm_hard_alarm()` (@cite TG canonical_machine.c:600-616): hard stop, a
 * QUEUED spindle off, SHUTDOWN. With the runtime stopped the queued spindle
 * off never runs in the model (@behaviour TG-HARD-ALARM-SPINDLE, UNVERIFIED).
 */
export function hardAlarm(board: TgState, status: number): void {
  board.motion.halt(boardTime(board));
  queueCommand(board, 'spindle off (hard alarm)', () => {
    board.spindle = 'off';
  });
  exception(board, status);
  board.machine = 'shutdown';
  board.homed = unhomed();
  board.progress++;
}

/** `cm_clear()` (@cite TG canonical_machine.c:590-598). */
export function clear(board: TgState): void {
  if (board.machine !== 'alarm') return;
  board.machine = board.cycle === 'off' ? 'programStop' : 'cycle';
  board.device.sideEffects.push({ t: boardTime(board), what: 'alarm-cleared', via: 'clear' });
}

/** `cm_feedhold_sequencing_callback()` (@cite TG canonical_machine.c:1263-1291). */
export function feedholdSequencing(board: TgState, now: number): void {
  beginHold(board, now);
  if (board.queueFlushRequested) {
    const stopped = board.motionState === 'stop' || (board.motionState === 'hold' && board.hold === HOLD.HOLD);
    if (stopped && board.motion.runtimeIdle()) {
      board.queueFlushRequested = false;
      queueFlush(board, now);
    }
  }
  const processing = board.hold === HOLD.SYNC || board.hold === HOLD.PLAN || board.hold === HOLD.DECEL;
  if (board.cycleStartRequested && !board.queueFlushRequested && !processing) {
    board.cycleStartRequested = false;
    board.hold = HOLD.END_HOLD;
    cycleStart(board);
    // mp_end_hold(): restart the held move
    board.motion.resume(now);
    board.hold = HOLD.OFF;
    board.motionState = board.motion.queue.length > 0 ? 'run' : 'stop';
    board.progress++;
  }
}

/** `cm_queue_flush()` (@cite TG canonical_machine.c:1293-1313): RX buffers, planner, then finalize now. */
function queueFlush(board: TgState, now: number): void {
  board.ring.clear();
  board.partial = '';
  board.partialOverflow = false;
  board.motion.flush(now);
  // @behaviour TG-FLUSH-REPORTS: the flush requests a queue report and an rx report (@cite TG
  // canonical_machine.c:1302-1303). The main loop prints the qr report (only when qv is not 0, in the js
  // syntax) and then `{"rx":n}`, always strict, whatever jv, js or qv (@cite TG controller.c:173-174;
  // report.c:489-528, :541-548). n is the free USB RX space, captured right after the reset.
  const rxFree = RX_BUFFER_SIZE - board.ring.count; // xio_get_usb_rx_free() (@cite TG xio/xio_usb.c:199-202)
  board.gm.position = board.motion.position(now);
  programFinalize(board, 'programStop');
  board.device.sideEffects.push({ t: now, what: 'queue-flush', via: '%' });
  const qv = board.settings.num('qv');
  if (qv !== 0) {
    const qr = board.motion.available();
    println(board, serialize(qv === 1 ? { qr } : { qr, qi: 0, qo: 0 }, board.settings.num('js') === 0));
  }
  println(board, `{"rx":${rxFree}}`);
  board.progress++;
}

export function cycleStart(board: TgState): void {
  board.machine = 'cycle'; // @cite TG canonical_machine.c:1379-1386
  if (board.cycle === 'off') board.cycle = 'machining';
  board.motorsEnergized = true;
}

/**
 * `_exec_program_finalize()` (@cite TG canonical_machine.c:1351-1377). It
 * overwrites the machine state, so a queued finalize clears a soft alarm
 * (@behaviour TG-QUEUED-END-CLEARS). At program END the spindle and coolant
 * off are themselves queued commands (@cite TG spindle.c:91-96; @behaviour TG-PROGRAM-END-SPINDLE).
 */
export function programFinalize(board: TgState, state: 'programStop' | 'programEnd'): void {
  board.machine = state;
  board.motionState = 'stop';
  if (board.cycle === 'machining') board.cycle = 'off';
  board.hold = HOLD.OFF;
  board.cycleStartRequested = false;
  if (state === 'programEnd') {
    board.gm.motionMode = 'cancel';
    board.gm.distance = 'abs';
    queueCommand(board, 'spindle off (program end)', () => {
      board.spindle = 'off';
    });
    queueCommand(board, 'coolant off (program end)', () => {
      board.flood = false;
      board.mist = false;
    });
  }
}

export function newMotion(board: TgState): Motion {
  return new Motion(PLANNER_POOL, {
    earliestStart: (block, t) => {
      if (board.machine === 'shutdown' || board.hold === HOLD.HOLD || board.hold === HOLD.END_HOLD) return null;
      if (board.hold !== HOLD.OFF) {
        // The hold is planned from line execution (mp_plan_hold_callback): non-moves still run (LIM-HOLD-DWELL).
        if (block.kind !== 'move') return t;
        board.hold = HOLD.HOLD;
        board.progress++;
        return null;
      }
      return t;
    },
    onStart: (block) => {
      // Only lines set MOTION_RUN, and only from STOP (@cite TG plan_exec.c:67-70)
      if (block.kind === 'move' && board.motionState === 'stop') board.motionState = 'run';
    },
    onFree: (_block, empty) => {
      if (empty && board.cycle !== 'off') programFinalize(board, 'programStop'); // cm_cycle_end() (@cite TG canonical_machine.c:1388-1394)
      board.progress++;
    },
    onHoldReached: () => {
      if (board.hold === HOLD.OFF) return;
      board.hold = HOLD.HOLD;
      board.progress++;
    },
    // @behaviour TG-INHIBITED-JOINT: an inhibited axis's joint is 0 on every segment (@cite TG kinematics.c:63)
    inhibited: (axis) => board.settings.num(`${AXES[axis] as string}am`) === AXIS_INHIBITED,
  });
}

export function queueBlock(board: TgState, block: Block): void {
  board.motion.push(block);
}

export function queueCommand(board: TgState, label: string, run: () => void): void {
  board.motion.push({ kind: 'command', label, line: board.gm.linenum, run });
}

function beginHold(board: TgState, now: number): void {
  if (board.feedholdRequested) {
    // @behaviour TG-RT-FEEDHOLD: honoured only in MOTION_RUN with no hold
    if (board.motionState === 'run' && board.hold === HOLD.OFF) {
      board.motionState = 'hold';
      board.hold = HOLD.SYNC;
      const how = board.motion.startHold(now, board.options.holdDecelMs ?? DEFAULT_HOLD_DECEL_MS);
      board.hold = how === 'decel' ? HOLD.DECEL : HOLD.SYNC;
    }
    board.feedholdRequested = false;
    board.progress++;
  }
}
