/** Scheduling and command dispatch for the edge-next model. */
import '../marker.ts';
import { TICK_MS } from './common.ts';
import { deferredSave } from './edgeOffsetSave.ts';
import { noteLoss, readline } from './edgeReader.ts';
import { interruptedSearch, isAlarmed, alarm, requestFeedhold, requestEndHold, requestQueueFlush, feedholdSequencing } from './edgeMachine.ts';
import { gcodeParser } from './edgeGcode.ts';
import { jsonParser } from './edgeJson.ts';
import { srDiffers, statusReportCallback, heartbeatCallback, feedLimitCallback, queueReportCallback } from './edgeReports.ts';
import { respond, respondGcode, textPrompt, println, eepromBusy, boardClock, boardTime } from './edgeOutput.ts';
import { ST, PLANNER_HEADROOM, PLANNER_STARTUP_MS, HOLD, type ReadResult, ALL_AXES_UNHOMED, edge45007OrLater } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

// =====================================================================
// Scheduling: the main loop runs while there is work
// =====================================================================

export function wake(board: EdgeState): void {
  if (board.tickTimer !== undefined || !board.booted) return;
  board.tickTimer = boardClock(board).setTimeout(() => tick(board), 0);
}

function tick(board: EdgeState): void {
  board.tickTimer = undefined;
  if (!board.booted) return;
  if (eepromBusy(board)) {
    // The main loop is stalled until the EEPROM write ends.
    board.tickTimer = boardClock(board).setTimeout(() => tick(board), Math.max(0, board.eepromBusyUntil - boardTime(board)));
    return;
  }
  if (board.listening !== undefined) return; // the end of the 100 ms wakes the loop (edgeOffsetSave.ts)
  if (board.lostInSave) {
    board.lostInSave = false;
    noteLoss(board);
  }
  for (let i = 0; i < 256; i++) {
    if (!pass(board) || board.listening !== undefined) break;
  }
  if (controllerBusy(board)) board.tickTimer = boardClock(board).setTimeout(() => tick(board), TICK_MS);
  else scheduleHeartbeat(board);
}

/** While idle with a heartbeat on, wake the loop when the next `{"hb":...}` line is due. */
function scheduleHeartbeat(board: EdgeState): void {
  if (board.hbS <= 0) return;
  const clock = boardClock(board);
  if (board.hbTimer !== undefined) clock.clearTimeout(board.hbTimer);
  const due = Math.max(0, board.hbQuietSince + board.hbS * 1000 - boardTime(board));
  board.hbTimer = clock.setTimeout(() => {
    board.hbTimer = undefined;
    wake(board);
  }, due);
}

/** Anything that needs the loop to keep running. */
function controllerBusy(board: EdgeState): boolean {
  return (
    (board.options.feedLimitStep3 === true && board.fi > 0 && board.feedGaps.job === 1) ||
    board.ring.count > 0 ||
    board.pool.length > 0 ||
    board.charHeld !== null ||
    board.gapReport ||
    board.offsetsOwed ||
    board.motion.queue.length > 0 ||
    board.motion.current() !== null ||
    (board.hold !== HOLD.OFF && board.hold !== HOLD.HOLD) ||
    pendingRequests(board)
  );
}

/**
 * One pass of `_controller_HSM()` (@cite EN controller.c:157-205). A
 * routine returning EAGAIN ends the pass, so lower routines wait. Returns
 * true if anything happened.
 */
function pass(board: EdgeState): boolean {
  const before = board.progress;
  const now = boardTime(board);
  board.motion.advance(now);
  board.probe.sense();
  enquiryHandler(board);
  limitSwitchHandler(board);
  startupCallback(board, now);
  const defer = stoppedSearch(board, now);
  if (!defer) dispatchControl(board);
  heartbeatCallback(board, now);
  feedLimitCallback(board, now);
  statusReportCallback(board, now);
  queueReportCallback(board);
  feedholdSequencing(board, now);
  board.motion.advance(now);
  const probe = board.probe.callback(); // cm_probe_callback(), EAGAIN while busy or after a stage (@cite EN controller.c:194)
  if (probe === 'stepped') return true;
  if (probe === 'busy') return board.progress !== before;
  deferredSave(board);
  if (eepromBusy(board)) return false;
  if (defer || !syncToMotion(board)) return board.progress !== before;
  // @behaviour EN-PLANNER: a line is read only with 12 free buffers (@cite EN controller.c:620-626)
  if (board.motion.available() < PLANNER_HEADROOM) return board.progress !== before;
  dispatchCommand(board);
  return board.progress !== before;
}

// =====================================================================
// Controller routines
// =====================================================================

function enquiryHandler(board: EdgeState): void {
  if (!board.enquiryRequested) return;
  board.enquiryRequested = false;
  // @behaviour EN-RT-ENQ: answered from the main loop (@cite EN controller.c:542-548)
  println(board, '{"ack":true}');
}

function limitSwitchHandler(board: EdgeState): void {
  // @behaviour EN-LIMIT (@cite EN controller.c:493-514)
  if (board.machine === 'alarm' || board.machine === 'panic' || board.machine === 'shutdown') return;
  if (board.limitAsserted === 0) return;
  const input = board.limitAsserted;
  board.limitAsserted = 0;
  alarm(board, ST('LIMIT_SWITCH_HIT'), `input ${input}`);
  board.homed = ALL_AXES_UNHOMED();
  board.completedHome = false;
  board.progress++;
}

function startupCallback(board: EdgeState, now: number): void {
  // @behaviour EN-STARTUP-DELAY (@cite EN planner.c:474-489)
  if (board.startupPending && isAlarmed(board) === 0 && board.hold === HOLD.OFF && now - board.startupStarted >= PLANNER_STARTUP_MS) {
    board.startupPending = false;
    board.motion.advance(now);
    board.progress++;
  }
}

function dispatchControl(board: EdgeState): void {
  if (board.queueFlushInput || board.queueFlushInputDue) return; // :312-314 (E146)
  dispatchFrom(board, readline(board, 'ctrl'));
}

function dispatchCommand(board: EdgeState): void {
  if (board.queueFlushInput || board.queueFlushInputDue) return; // :288-290
  dispatchFrom(board, readline(board, 'both'));
}

function dispatchFrom(board: EdgeState, read: ReadResult): void {
  if (read === null) return;
  board.progress++;
  if (read === 'damaged') {
    // @behaviour EN-E162: a line that lost bytes never runs; the first raises ALARM 13 (@cite EN controller.c:262-272)
    alarm(board, ST('BUFFER_FULL'), 'input lost');
    respond(board, ST('BUFFER_FULL'), {}, { tid: undefined });
    return;
  }
  if (read.overflow) {
    // @behaviour EN-OVERLONG: one error, never run, no alarm (@cite EN controller.c:245-254)
    respond(board, ST('INPUT_EXCEEDS_MAX_LENGTH'), {}, { tid: undefined });
    return;
  }
  dispatchKernel(board, read.line);
}

/** `_dispatch_kernel()` (@cite EN controller.c:359-422). */
function dispatchKernel(board: EdgeState, raw: string): void {
  if (rejectMalformed(board, raw)) return;
  let line = raw.replace(/^[ \t"]+/, '');
  // @behaviour EN-TEXT-MODE: a stray leading `?` is stripped and the rest runs (E053, :367-371)
  if (line.startsWith('?') && line.length > 1) line = line.slice(1);
  const c = line[0];
  if (c === undefined) {
    if (board.commMode === 'text') textPrompt(board);
    return;
  }
  if (c === '!') requestFeedhold(board);
  else if (c === '~') requestEndHold(board);
  else if (c === '%') requestQueueFlush(board);
  else if (c === '\x05') board.enquiryRequested = true;
  else if (c === '{') {
    board.commMode = 'json';
    jsonParser(board, line);
  } else if ('$?Hh'.includes(c)) {
    // @behaviour EN-TEXT-MODE: `$ ? H h` switch to text mode (:390-393)
    board.commMode = 'text';
    textPrompt(board); // the text command itself is not executed (LIM-TEXT)
  } else if (board.commMode === 'text') {
    gcodeParser(board, line);
    textPrompt(board);
  } else if (takeRefusal(board, line) !== undefined) {
    respondGcode(board, board.lastRefusal, line);
  } else {
    dispatchGcode(board, line);
  }
  if (board.motionSyncRequested !== null) {
    board.motionSync = board.motionSyncRequested;
    board.motionSyncRequested = null;
  }
}

function takeRefusal(board: EdgeState, line: string): number | undefined {
  const r = board.refusals.find((x) => x.count > 0 && x.match.test(line));
  if (r === undefined) return undefined;
  r.count--;
  board.lastRefusal = r.status;
  return r.status;
}

/** `_sync_to_motion()`: M400 holds the next data line until drained (@cite EN controller.c:587-618). */
function syncToMotion(board: EdgeState): boolean {
  if (board.motionSync === null) return true;
  const alarmed = isAlarmed(board);
  const busy = board.motion.queue.length > 0 || !board.motion.runtimeIdle();
  if (alarmed === 0 && busy) return false;
  // @behaviour EN-M400
  const sync = board.motionSync;
  board.motionSync = null;
  respond(board, alarmed, { gc: 'M400' }, { tid: sync.tid, forceBody: true });
  board.progress++;
  return true;
}

function pendingRequests(board: EdgeState): boolean {
  return (
    board.queueFlushRequested ||
    board.queueFlushInput ||
    board.queueFlushInputDue ||
    board.endHoldRequested ||
    board.jobKillRequested ||
    board.enquiryRequested ||
    board.limitAsserted !== 0 ||
    board.motionSync !== null ||
    board.startupPending ||
    board.probe.busy() ||
    board.srRequestAt !== null ||
    srDiffers(board)
  );
}

function dispatchGcode(board: EdgeState, line: string): void {
  const status = gcodeParser(board, line);
  // controller_defer_motion_response(): an accepted M400 answers when drained (@cite EN controller.c:576-585)
  if (board.motionSyncRequested !== null && status !== 0) board.motionSyncRequested = null;
  if (board.motionSyncRequested === null) respondGcode(board, status, line);
}

// @behaviour EN-NUL-LINE: TinyG #322.
function rejectMalformed(board: EdgeState, raw: string): boolean {
  if (!edge45007OrLater(board.options.build?.fb) || !(raw.includes('\0') || raw.includes('\xff'))) return false;
  if (raw.replace(/[\0\xff \t]/g, '')) respondGcode(board, ST('INVALID_OR_MALFORMED_COMMAND'), '');
  return true;
}

// 450.07 bench trace b2-stop-homing. The last stat poll straddled
// deceleration. Preserve its order behind the asynchronous homing error.
function stoppedSearch(board: EdgeState, now: number): boolean {
  if (!interruptedSearch(board)) return false;
  // r2-zhome-success-try, 215.113: the pulse starts the hold internally.
  if (board.options.lostZLatch && board.hold === HOLD.OFF && board.motion.position(now)[2] <= -16.379) requestFeedhold(board);
  // Simulate only the final 55 ms window seen at 22.206–22.261.
  if (board.hold === HOLD.DECEL_TO_ZERO) return (board.motion.decelerationRemaining(now) ?? Infinity) <= 55;
  if (board.hold === HOLD.HOLD) {
    if ((board.options.build?.fb ?? 0) >= 450.08) {
      // 450.08 8a185ec3, bench-201/so/homing, 25 traces. Retire the held
      // block at the actual stop instead of reporting its endpoint.
      board.motion.flush(now);
      board.gm.position = board.motion.position(now);
      board.cycle = 'off';
      board.machine = 'programStop';
    } else board.motion.strandSearch();
    board.completedHome = false;
    const axis = board.options.lostZLatch ? 'z' : (board.options.missingHomeSwitch ?? 'z');
    board.homed['xyz'.indexOf(axis)] = false;
    board.homingCycle = false;
    board.motionState = 'stop';
    board.hold = HOLD.OFF;
    respond(board, 240, {}, { tid: undefined, msg: 'Homing error - ' + axis.toUpperCase() + ' axis' });
  }
  return false;
}
