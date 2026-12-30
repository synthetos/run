/**
 * Short stop-path texts SAFETY quotes outside the numbered warnings
 * (§4.3 "Web Lock", §4.4 Pause step 4, §4.9 timeout row, the H-row for
 * other tabs). Not W-numbered; checked against SAFETY.md by strings.test.ts.
 */
export const STOP_TEXT = Object.freeze({
  /** §4.4 Pause step 4 (amended 2026-11-02): Pause was sent and no hold is reported yet. Brief; resolves. */
  pausing: 'Pausing…',
  /** §4.4 Pause step 4 (amended 2026-11-02): no hold reported within a couple of seconds of a Pause. */
  pauseNoAnswer: 'Pause not confirmed. Use your E-stop if it’s still moving.',
  /** §4.3, §4.9: a stop request no machine worker acknowledged within 250 ms. */
  notDelivered: 'STOP NOT DELIVERED — use your E-stop',
  /** §2 H-row and §4.3: an observer tab. */
  noController: 'No tab controls this machine.',
  controlledElsewhere: 'Machine is controlled in another tab',
  /** §4.4, OD-6: the Stop job button label (no longer "spindle off"). */
  stopJob: 'Stop job',
  /** §4.4 step 5, OD-6: the machine strip while held. */
  paused: 'Paused',
  /** §4.4 step 5, OD-6: the machine strip while held with the spindle commanded on. */
  pausedSpindleOn: 'Paused · spindle still on',
  /** §4.4 step 5, OD-6: a Pause pressed while the machine was idle. */
  pausedIdle: 'Paused: the machine was idle, nothing changed',
  /** §4.4 Stop job, Phase 2 (§4.5b): the flush sequence completed. */
  stopped: 'Stopped: queue cleared, spindle and coolant off',
  /** §4.4 Resume, Phase 2 (§4.5b): `~` was written for a hold this session made. */
  resumed: 'Resumed',
});

/** Shared by interrupted homing and failed fault acknowledgement. */
export const BOARD_NOT_STOPPED = 'The board has not stopped.';
export const RESET_AFTER_INTERRUPTED_HOME = 'Reset or power-cycle the controller, then reload this page and connect again.';
export const FAILED_HOME_ADVICE = 'Homing failed. ' + RESET_AFTER_INTERRUPTED_HOME;
