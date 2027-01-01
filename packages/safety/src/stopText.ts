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

/** `pausedIdle` without its second half: a change went out before the Pause, and no read-back has shown yet what it did. */
export const PAUSED_AT_REST = 'Paused: the machine was idle';

/** Shared by interrupted homing and failed fault acknowledgement. */
export const BOARD_NOT_STOPPED = 'The board has not stopped.';
/** The same after a refused fault acknowledgement, when the board is in a completed hold with a queue. */
export const BOARD_PAUSED_WITH_MOVES = 'The board is paused with moves still waiting.';
export const RESET_AND_RECONNECT = 'Reset or power-cycle the controller, then reload this page and connect again.';
export const FAILED_HOME_ADVICE = 'Homing failed. ' + RESET_AND_RECONNECT;

/** W6 after a reload (owner, 2026-12-30): the question. */
export const w6ReloadQuestion = (): string => 'Is the position still right?';

/** Its sentence when this is the board of the unfinished session. */
export const w6ReloadBody = (): string => 'Run closed while connected to this board. If the machine was bumped or moved by hand, choose Not sure.';

/** Its two answers: `positionVerify`, and closing the question for this connection. */
export const w6ReloadVerify = (): string => 'Position is right';
export const w6ReloadLater = (): string => 'Not sure';

/** W6 when no answer trusts the position: the title in place of either question. */
export const w6NotVerified = (): string => 'Position not verified';

/** W6 after a job that was cut off (amendment 2026-12-30): the title in place of the question. */
export function w6CutJobQuestion(): string {
  return 'The last job was cut off.';
}

/** Its sentence while the board reports the spindle on. */
export function w6CutJobBodySpindleOn(): string {
  return `The spindle is on. Stop job turns it off. ${w6CutJobBody()}`;
}

/** Its sentence otherwise. */
export function w6CutJobBody(): string {
  return 'The tool may still be in the work. Home the machine or set its position before the next job.';
}

/** The machine strip's line after a job that was cut off. */
export function w6CutJobStrip(): string {
  return 'Position not verified: the last job was cut off.';
}

/** The machine strip at rest, with no job running, while the board reports the spindle on. */
export function w6SpindleOn(): string {
  return 'The spindle is on.';
}
