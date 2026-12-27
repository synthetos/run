/** Boot, scheduler and serial input for the 440.21 model. */
import '../marker.ts';
import { DEFAULT_BOOT_MS, ModelGapError, TICK_MS } from './common.ts';
import { RxRing } from './rxRing.ts';
import { hardAlarm, feedholdSequencing, newMotion } from './tgMachine.ts';
import { gcodeParser } from './tgGcode.ts';
import { runGcodeAsJson, jsonParser } from './tgJson.ts';
import { snapshotSr, srDiffers, statusReportCallback } from './tgReports.ts';
import { banner, textPrompt, transmit, recordEvent, boardClock, boardTime } from './tgOutput.ts';
import { ST, CHAR, RX_BUFFER_SIZE, XOFF_LO, INPUT_BUFFER_LEN, PLANNER_HEADROOM, WATCHDOG_RESET_MS, HOLD, FW_BUILD, fresh, unhomed } from './tgDefinitions.ts';
import type { TgState } from './tgState.ts';

// ---------------------------------------------------------------- power

export function powerUp(board: TgState, printBanners: boolean): void {
  const clock = boardClock(board);
  if (board.bootTimer !== undefined) clock.clearTimeout(board.bootTimer);
  if (board.tickTimer !== undefined) clock.clearTimeout(board.tickTimer);
  board.bootTimer = undefined;
  board.tickTimer = undefined;
  resetRam(board);
  // @behaviour TG-EEPROM: record 0 holds the build; any other build resets every setting (@cite TG config.c:129-165)
  const freshEeprom = board.settings.eeprom['__build'] !== FW_BUILD;
  if (freshEeprom) {
    board.settings.resetToDefaults();
    board.settings.eeprom['__build'] = FW_BUILD;
  } else {
    board.settings.load();
  }
  if (!printBanners) {
    board.booted = true;
    board.machine = 'ready';
    board.combined = 1;
    snapshotSr(board);
    return;
  }
  board.booted = false;
  board.machine = 'initializing';
  const delay = (board.options.bootMs ?? DEFAULT_BOOT_MS) + board.bannerDelayMs;
  board.bootTimer = clock.setTimeout(() => {
    board.bootTimer = undefined;
    // @behaviour TG-BANNER: an `r` with footer revision 1, through json_print_response (@cite TG report.c:88-118).
    // A fresh EEPROM prints "Initializing" after the defaults (jv 2) are set, while INITIALIZING, so in full
    // (@cite TG config.c:164). An EEPROM boot prints no "Loading configs" line: it is printed while jv is
    // still 0 (JV_SILENT) in RAM, before the stored jv is read (@cite TG config.c:134; json_parser.c:485).
    if (freshEeprom) banner(board, ST('INITIALIZING'), 'Initializing configs to default settings', false);
    board.machine = 'ready';
    board.combined = 1;
    // SYSTEM READY comes after the machine is READY (@cite TG main.c:131-143), so the jv filter applies: at jv=1
    // `msg` is dropped and only fv, fb, hp, hv and id remain; at jv=0 nothing is printed (@behaviour TG-BANNER-JV).
    banner(board, 0, 'SYSTEM READY', true);
    board.booted = true;
    snapshotSr(board);
  }, delay);
}

function resetRam(board: TgState): void {
  board.ring = new RxRing(RX_BUFFER_SIZE);
  board.partial = '';
  board.partialOverflow = false;
  board.xoffSent = false;
  board.hostXoff = false;
  board.txStalled = false;
  board.txHeld = [];
  board.resetRequested = false;
  board.feedholdRequested = false;
  board.queueFlushRequested = false;
  board.cycleStartRequested = false;
  board.limitThrown = false;
  board.commMode = 'json';
  board.linelen = 0;
  board.cycle = 'off';
  board.motionState = 'stop';
  board.hold = HOLD.OFF;
  board.homed = unhomed();
  board.gm = fresh();
  board.spindle = 'off';
  board.mist = false;
  board.flood = false;
  board.motorsEnergized = false;
  board.motion = newMotion(board);
  board.lastSrAt = -Infinity;
}

// ---------------------------------------------------------------- scheduling

export function wake(board: TgState): void {
  if (board.tickTimer !== undefined || !board.booted) return;
  board.tickTimer = boardClock(board).setTimeout(() => tick(board), 0);
}

function tick(board: TgState): void {
  board.tickTimer = undefined;
  if (!board.booted) return;
  for (let i = 0; i < 256; i++) {
    if (!pass(board)) break;
  }
  if (controllerBusy(board)) board.tickTimer = boardClock(board).setTimeout(() => tick(board), TICK_MS);
}

function controllerBusy(board: TgState): boolean {
  if (board.device.loopBlocked()) return false;
  return (
    board.ring.count > 0 ||
    board.resetRequested ||
    board.feedholdRequested ||
    board.queueFlushRequested ||
    board.cycleStartRequested ||
    board.limitThrown ||
    board.motion.queue.length > 0 ||
    board.motion.current() !== null ||
    (board.hold !== HOLD.OFF && board.hold !== HOLD.HOLD) ||
    srDiffers(board)
  );
}

/** One pass of `_controller_HSM()` (@cite TG controller.c:151-190). */
function pass(board: TgState): boolean {
  // A print that waits for TX room never returns: nothing in the loop runs, not even the reset handler.
  if (board.device.loopBlocked()) return false;
  const before = board.progress;
  const now = boardTime(board);
  board.motion.advance(now);
  if (board.resetRequested) {
    board.resetRequested = false;
    recordEvent(board, '^X serviced by the main loop: watchdog reset');
    freezeThenReset(board);
    return true;
  }
  // _shutdown_idler(): EAGAIN in SHUTDOWN blocks everything below (@cite TG controller.c:303-312)
  if (board.machine === 'shutdown') return board.progress !== before;
  limitSwitchHandler(board);
  feedholdSequencing(board, now);
  board.motion.advance(now);
  statusReportCallback(board, now);
  // @behaviour TG-PLANNER: a line is read only with 4 free buffers; JSON waits too (@cite TG controller.c:183-188)
  if (board.motion.available() < PLANNER_HEADROOM) return board.progress !== before;
  commandDispatch(board);
  return board.progress !== before;
}

function freezeThenReset(board: TgState): void {
  const clock = boardClock(board);
  board.motion.halt(boardTime(board));
  board.booted = false;
  if (board.tickTimer !== undefined) clock.clearTimeout(board.tickTimer);
  board.tickTimer = undefined;
  if (board.bootTimer !== undefined) clock.clearTimeout(board.bootTimer);
  board.bootTimer = clock.setTimeout(() => powerUp(board, true), WATCHDOG_RESET_MS);
}

// ---------------------------------------------------------------- controller

/** @behaviour TG-HARD-ALARM: a limit switch is a hard alarm, not ignored in a soft alarm only (@cite TG controller.c:427-434). */
function limitSwitchHandler(board: TgState): void {
  if (board.machine === 'alarm' || !board.limitThrown) return;
  board.limitThrown = false;
  hardAlarm(board, ST('LIMIT_SWITCH_HIT'));
}

/** `_command_dispatch()` (@cite TG controller.c:201-289). */
function commandDispatch(board: TgState): void {
  const line = gets(board);
  if (line === null) return;
  board.progress++;
  board.linelen = line.length + 1; // @cite TG controller.c:251
  const c = line[0]?.toUpperCase();
  if (c === '!') board.feedholdRequested = true;
  else if (c === '%') board.queueFlushRequested = true;
  else if (c === '~') board.cycleStartRequested = true;
  else if (c === undefined) {
    if (board.commMode !== 'json') textPrompt(board);
  } else if (c === '$' || c === '?' || c === 'H') {
    board.commMode = 'text';
    textPrompt(board);
  } else if (c === '{') {
    board.commMode = 'json';
    jsonParser(board, line);
  } else if (board.commMode === 'json') {
    runGcodeAsJson(board, line);
  } else {
    gcodeParser(board, line);
    textPrompt(board);
  }
}

/** `xio_gets()` in character mode: one line from the ring; an overlong line is cut (model: rejected 107). */
function gets(board: TgState): string | null {
  for (;;) {
    const next = board.ring.shift();
    if (next === undefined) return null;
    if (board.xoffSent && board.ring.count < XOFF_LO) {
      board.xoffSent = false;
      transmit(board, [CHAR.XON]);
    }
    if (next.byte === CHAR.CR || next.byte === CHAR.LF) {
      const line = board.partial;
      const overflow = board.partialOverflow;
      board.partial = '';
      board.partialOverflow = false;
      if (overflow) throw new ModelGapError('440.21 overlong-line handling');
      return line;
    }
    if (board.partial.length >= INPUT_BUFFER_LEN - 1) board.partialOverflow = true;
    else board.partial += String.fromCharCode(next.byte);
  }
}
