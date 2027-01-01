/** Power-up, EEPROM loading and watchdog resets for the edge-next model. */
import '../marker.ts';
import { FeedGaps } from './feedGaps.ts';
import { DEFAULT_BOOT_MS } from './common.ts';
import { RxRing } from './rxRing.ts';
import { e060 } from './edgeCycle.ts';
import { newMotion } from './edgePlanner.ts';
import { snapshotSr, storeSrList, loadSrList } from './edgeReports.ts';
import { banner, boardClock, boardTime } from './edgeOutput.ts';
import { RX_BUFFER_SIZE, PLANNER_POOL, WATCHDOG_RESET_MS, HOLD, SR_DEFAULTS, ALL_AXES_UNHOMED, EN_FRESH_GCODE } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

// =====================================================================
// Power, boot, reset
// =====================================================================

export function powerUp(board: EdgeState, printBanners: boolean): void {
  const clock = boardClock(board);
  if (board.bootTimer !== undefined) clock.clearTimeout(board.bootTimer);
  if (board.tickTimer !== undefined) clock.clearTimeout(board.tickTimer);
  if (board.motorOffTimer !== undefined) clock.clearTimeout(board.motorOffTimer);
  if (board.hbTimer !== undefined) clock.clearTimeout(board.hbTimer);
  board.bootTimer = undefined;
  board.tickTimer = undefined;
  board.motorOffTimer = undefined;
  board.hbTimer = undefined;
  board.bootAt = boardTime(board);
  if (board.listening !== undefined) clock.clearTimeout(board.listening);
  board.listening = undefined;
  board.offsetsOwed = false;
  board.lostInSave = false;
  resetRam(board);
  const fresh = loadSettings(board);
  if (!printBanners) {
    board.booted = true;
    board.machine = 'ready';
    snapshotSr(board);
    return;
  }
  board.booted = false;
  board.machine = 'initializing';
  const delay = (board.options.bootMs ?? DEFAULT_BOOT_MS) + board.bannerDelayMs;
  board.bootTimer = clock.setTimeout(() => {
    board.bootTimer = undefined;
    // @behaviour EN-BANNER: bare `sr` banners, always strict (@cite EN report.c:70-102; config.c:311, :359; controller.c:213-217)
    banner(board, fresh ? 'Initializing configs to default settings' : 'Loading configs from EEPROM');
    board.machine = 'ready';
    banner(board, 'SYSTEM READY');
    board.booted = true;
    snapshotSr(board);
  }, delay);
}

/** Interrupts off (no motion, no reports, no RX), then the watchdog reset (WDTO_15MS). */
export function freezeThenReset(board: EdgeState): void {
  const clock = boardClock(board);
  board.motion.halt(boardTime(board));
  board.booted = false;
  if (board.tickTimer !== undefined) clock.clearTimeout(board.tickTimer);
  board.tickTimer = undefined;
  if (board.hbTimer !== undefined) clock.clearTimeout(board.hbTimer);
  board.hbTimer = undefined;
  board.hbS = 0;
  if (board.bootTimer !== undefined) clock.clearTimeout(board.bootTimer);
  board.bootTimer = clock.setTimeout(() => powerUp(board, true), WATCHDOG_RESET_MS);
}

function resetRam(board: EdgeState): void {
  board.overrides.reset();
  board.ring = new RxRing(RX_BUFFER_SIZE);
  board.rxInLine = false;
  board.xoffSent = false;
  board.hostXoff = false;
  board.txHeld = [];
  board.rxLost = false;
  board.lostOpen = false;
  board.lineDamaged = false;
  board.gapReport = false;
  board.partial = '';
  board.partialOverflow = false;
  board.flushMarked = false;
  board.firstAfterFlush = false;
  board.pool = [];
  board.filling = false;
  board.charHeld = null;
  board.linelen = 0;
  board.enquiryRequested = false;
  board.jobKillRequested = false;
  board.limitAsserted = 0;
  board.commMode = 'json';
  board.motionSync = null;
  board.motionSyncRequested = null;
  board.cycle = 'off';
  board.motionState = 'stop';
  board.hold = HOLD.OFF;
  board.programPaused = false;
  board.queueFlushRequested = false;
  board.queueFlushInput = false;
  board.queueFlushInputDue = false;
  board.endHoldRequested = false;
  board.homed = ALL_AXES_UNHOMED();
  board.completedHome = false;
  board.gm = EN_FRESH_GCODE();
  board.toolSelect = 0;
  board.spindle = 'off';
  board.holdOutputs.clear();
  board.spindleCcw = false;
  board.mist = false;
  board.flood = false;
  board.motorsEnergized = false;
  board.startupPending = false;
  board.motion = newMotion(board);
  board.srRequestAt = null;
  board.hbS = 0;
  board.fi = 0;
  board.fiRunning = false;
  board.feedGaps = new FeedGaps();
  board.homingCycle = false;
  board.lastQr = PLANNER_POOL;
  board.probe.reset();
}

function loadSettings(board: EdgeState): boolean {
  // EEPROM: a record-0 layout marker other than layout 2 means "not set up": write the defaults
  // (@behaviour EN-EEPROM; @cite EN config.c:292-299, :342-360).
  const layout = board.options.build?.layout ?? 10002;
  // @behaviour EN-45005: layout 3 keeps stored settings and removes only retired hold keys.
  if (board.options.build?.fb === 450.05 && [10001, 10002, 10003].includes(board.settings.eeprom['__layout'] ?? 0)) {
    for (const key of ['spph', 'spde', 'coph']) delete board.settings.eeprom[key];
    board.settings.eeprom['__layout'] = layout;
  }
  const fresh = board.settings.eeprom['__layout'] !== layout;
  if (fresh) {
    board.settings.resetToDefaults();
    if (board.options.rxm !== undefined) {
      board.settings.setRam('rxm', board.options.rxm);
      board.settings.persist('rxm');
    }
    board.settings.eeprom['__layout'] = layout;
    storeSrList(board, board.options.srList ?? SR_DEFAULTS);
  } else {
    board.settings.load();
    loadSrList(board);
  }
  if (e060(board)) for (const key of ['spph', 'spde', 'coph']) {
    const value = board.settings.eeprom[key];
    if (typeof value === 'number') board.settings.setRam(key, value);
  }
  return fresh;
}
