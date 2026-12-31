/** Base states of the connection and motion statechart (SAFETY §3). */
export const BASE_STATES = Object.freeze([
  'NOT_CONNECTED',
  'PORT_REQUEST',
  'OPENING',
  'IDENTIFYING',
  'READING',
  /** The board's id does not match the selected profile: the user picks the machine. */
  'BLOCKED',
  'CONNECTED_UNKNOWN',
  'IDLE_UNHOMED',
  'IDLE_HOMED',
  'JOGGING',
  'HOMING',
  'SETTINGS_WRITE',
  'JOB_LOADED',
  'PREFLIGHT_OK',
  /** SAFETY §3 "JOB_LOADED → PREFLIGHT_OK | BLOCKED": named apart from the machine BLOCKED above. */
  'PREFLIGHT_BLOCKED',
  'ARMED',
  'PREAMBLE',
  'RUNNING',
  'HOLD_REQUESTED',
  'HELD',
  'BARRIER_DRAINING',
  'PROGRAM_PAUSED',
  'END_HOLDBACK',
  'DONE',
  'STOPPING_JOB',
  'ALARM',
  'SHUTDOWN',
  'PANIC',
  'INTERLOCK',
  'BOOTLOADER_MODE',
] as const);

export type BaseState = (typeof BASE_STATES)[number];

/** Overlays, in precedence order (SAFETY §3: FAULT > LOST > ORPHANED_MOTION > UNKNOWN > STALE > READ_ONLY > NEEDS_REVIEW). */
export const OVERLAYS = Object.freeze(['FAULT', 'LOST', 'ORPHANED_MOTION', 'UNKNOWN', 'STALE', 'READ_ONLY', 'NEEDS_REVIEW'] as const);

export type Overlay = (typeof OVERLAYS)[number];

/** Every intent the matrix decides (SAFETY §4.1 rows, RUN_PLAN §5.5 cloud intents). */
export const INTENTS = Object.freeze([
  'feedhold',
  'stopJob',
  'postStopLift',
  'spindleOffNow',
  'read',
  'enq',
  'resetController',
  'ackFault',
  'acknowledgeLost',
  'positionVerify',
  'keepBoardSettings',
  'jog',
  'home',
  'consoleLine',
  'spindleOn',
  'setWorkZero',
  /** Phase 2: rapid to work zero, Z raised first in machine coordinates (WORKSPACE_FEATURES Jog). */
  'goToZero',
  /**
   * One typed G0/G1/G2/G3/G4 line from the terminal (H91, owner 2026-11-09): idle only, one at a time, checked by the
   * session like a one-line job (sanitiser, travel), then confirmed by polled idle like go to zero.
   */
  'typedMove',
  /** Phase 2: `{"clear":null}` after the user read why the controller alarmed (C13). */
  'clearAlarm',
  /**
   * The `G90` (with `G20` when the board was in inches) that follows a successful Clear alarm when the alarm ended a
   * jog, go to zero or probe of run's (OD-19, 2026-11-08). Never a user request: the session issues it once.
   */
  'alarmRestore',
  /** Phase 2 (amendment 2026-11-02): `G28.3` sets the machine position here without moving, for machines without homing switches (C26). */
  'setMachinePosition',
  /** Phase 2 (amendment 2026-11-02): a temporary offset, `G92` (C27), and clearing it, `G92.1` (C28). Not saved on the controller. */
  'tempOffset',
  /** Phase 2 (amendment 2026-11-02): select the work coordinate system, `G54`..`G59` (C29). */
  'selectCoordSystem',
  /**
   * Probe Z (owner 2026-11-07; SAFETY §4.5c, H90): the touch test, the probe after C39 (`G21`, then one `G91 G38.2`)
   * and the zero it sets (`G10 L20`). The session decides every command again (approved edge-next 450.02+ only).
   */
  'probeZ',
  /** Probe Z: Cancel before the probe and "The plate is off". They write nothing to the controller. */
  'probeZClose',
  /**
   * The session's own status-report configuration at connect (amendment 2026-11-02, H64): the persisted
   * status report list (`{sr:{...}}`), `sv`, an absurd `si`, and the RAM-only heartbeat (`{"rt":{"hb":N}}`).
   * Never a user request: the session issues it once per link and reads every value back.
   */
  'configureReports',
  'optionalStop',
  /**
   * Phase 3 (jobs, owner 2026-11-02; SAFETY §4.4a): start streaming the loaded job, from idle, after the start
   * preconditions (C30-C32, C36). The session itself checks the job, the line mode and the board.
   */
  'startJob',
  /** Phase 3: one line of the running job, written only while RUNNING (the streamer's own lines). */
  'jobLine',
  /**
   * The modes the preview assumes (`G90`, `G21`, `G17`, `G91.1`), written before the first line when the file moves
   * before setting them and the board holds another (OD-19, 2026-11-08). Never a user request; PREAMBLE only.
   */
  'jobModes',
  /**
   * Phase 3: the line-mode switch `{"rxm":1}` for a job and the write that puts the board's own value back
   * (SAFETY H77): its own reviewed intent, never a settings write. Only while nothing moves.
   */
  'lineMode',
  /** Phase 3: the RAM-only `rt` lines of a job, the job flag (`{"rt":{"job":N}}`) and the feed-limit window (`{"rt":{"fi":N}}`). */
  'jobRuntime',
  /** Phase 3: the window's breakpoints for the loaded job. Writes nothing to the controller. */
  'jobBreakpoints',
  'settingsWrite',
  'applyProfile',
  'flash',
  'loadJob',
  'unloadJob',
  'loadLibraryJob',
  'arm',
  'start',
  'resume',
  'connect',
  'disconnect',
  'signOut',
  'switchAccount',
  'deleteArmedFile',
  'changeProfile',
  'forgetMachine',
  'cloudSync',
] as const);

export type Intent = (typeof INTENTS)[number];

/**
 * What kind of intent this is. `stop` is the normative stop class.
 * `motion`, `write`, `settings`, `reports` and `port` are the kinds a release can hold back.
 * `reports` (the session's status-report configuration, amendment 2026-11-02) is on only where the
 * release says so: it writes the persisted status report list, so it is never on in a read-only release.
 * `settings` (settings writes, SAFETY §4.6, amendment 2026-11-02) has a gate of
 * its own, so turning on other writes (work zero) never turns on settings
 * writes, and the reverse.
 */
export type IntentKind = 'stop' | 'read' | 'recovery' | 'session' | 'motion' | 'write' | 'settings' | 'reports' | 'jobs' | 'flash' | 'port' | 'job' | 'cloud';

/** The stop-class intents of the normative rule (SAFETY §4.1). */
export const STOP_CLASS: readonly Intent[] = Object.freeze(['feedhold', 'stopJob', 'spindleOffNow']);

/** What `allowed` needs to know about the session. Account state is deliberately absent (SAFETY §3, D1). */
export interface MatrixSnapshot {
  readonly base: BaseState;
  readonly overlays: readonly Overlay[];
  /** The capability probe has classified the board (SAFETY §3; ORPHANED_MOTION unclassified allows only `!` and reset). */
  readonly classified: boolean;
  /** The classified dialect answers ENQ (`caps.enq`, `tinyg-en` only; T-S24b). */
  readonly enqCapable: boolean;
  /** Stop job was pressed and the board reported the hold: the remaining identification questions may go out (SAFETY §4.4). */
  readonly identifyAfterStop?: true;
}

export type Decision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: string; readonly remedy: string; readonly citation: string };

/** Which intent kinds this release enables. */
export interface Release {
  readonly name: string;
  readonly motion: boolean;
  readonly write: boolean;
  readonly port: boolean;
  /**
   * Settings writes (kind `settings`). Absent means false. Turned on only by
   * the settings-write phase switch (settingsPhase.ts) for the bench and
   * staging environments.
   */
  readonly settings?: boolean;
  /**
   * The session's status-report configuration (kind `reports`, amendment 2026-11-02, H64): it may set the
   * board's persisted status report list, `sv` and an absurd `si`, and turn on the RAM-only heartbeat.
   * Absent means false. On with the Phase 2 motion release (bench and staging only).
   */
  readonly reports?: boolean;
  /**
   * Phase 3 jobs (kind `jobs`, owner 2026-11-02, SAFETY §4.4a): start a job, stream its lines, switch the board
   * to line mode for it and put the value back, and the job's RAM-only `rt` lines. Absent means false. Turned on
   * only by the jobs phase switch (jobsPhase.ts) for the bench and staging environments, on top of motion.
   */
  readonly jobs?: boolean;
  /**
   * The job's feed accounting (`{"rt":{"fi":N}}`, H78). Absent means false, and no release sets it today: bug N66
   * (firmware maintainer, 2026-11-05) leaves the motors a step or two from the reported position after holds. Its
   * cause is in every shipped TinyG, with or without `fi`, but `fi` changes the timing; it stays off until the
   * fixed build (the N66 merge, 450.02) is approved, then is turned on for that build only.
   */
  readonly feedAccounting?: boolean;
  /**
   * The firmware update (kind `flash`, owner 2026-11-03, SAFETY §4.8 as amended): the session's `{"boot":1}` into
   * the bootloader, after its own idle gate. Absent means false. Turned on only by the flasher phase switch
   * (flasherPhase.ts) for the bench and staging environments.
   */
  readonly flash?: boolean;
}

/** This release: Phase 0, no serial (ROADMAP P0-10, RUN_PLAN §11). */
export const CURRENT_RELEASE: Release = Object.freeze({ name: 'Phase 0', motion: false, write: false, port: false });

/**
 * Phase 1, bench read-only (ROADMAP P1-02, RUN_PLAN §11): a port may be
 * opened (`connect`), and nothing that moves the machine or writes to it is
 * allowed. With this release the only machine-path intents the matrix allows
 * are reads, the liveness probe (classified `tinyg-en` only), `ackFault`
 * and the stop class; `resetController` (^X) is a write and stays denied.
 * The machine session still maps Stop job and Spindle off to `!` alone in
 * this phase (SAFETY §4.4 READ_ONLY row): no ^D, `%` or M-code is ever sent.
 * The machine session uses this release in every build that has a
 * transport. Production does not get one: its deploy refuses any artifact
 * that carries the transport chunk and it serves `serial=()` (P1-09).
 */
export const PHASE_1_RELEASE: Release = Object.freeze({ name: 'Phase 1', motion: false, write: false, port: true });

/**
 * Phase 2, bench motion (owner, 2026-11-02; SAFETY §4.5b): Phase 1 plus the
 * motion intents (jog, go to zero, set work zero, spindle and coolant,
 * clear alarm, resume of a hold this session made). Settings writes are a
 * separate kind (`settings`), added on top by `withSettingsWrites` where the
 * settings switch allows it (settingsPhase.ts). The machine worker uses this release only where
 * the motion capability flag is on (bench and staging origins; never
 * production, apps/web/src/machine-worker/motionFlag.ts).
 */
export const PHASE_2_RELEASE: Release = Object.freeze({ name: 'Phase 2', motion: true, write: false, port: true, reports: true });

/**
 * Phase 1 plus settings writes (SAFETY §4.6, amendment 2026-11-02): as
 * `PHASE_1_RELEASE`, and the `settings` kind is on, so `settingsWrite` is
 * decided by its row (idle, approved firmware, no overlay but NEEDS_REVIEW).
 * Motion and every other write stay off. The machine worker uses it only
 * where `settingsWritesEnabled` says so (bench and staging, never production).
 */
export const PHASE_1_SETTINGS_RELEASE: Release = Object.freeze({ name: 'Phase 1 + settings writes', motion: false, write: false, port: true, settings: true });

/** Base states in which the serial port is open (from the first read of IDENTIFYING onwards). */
export const PORT_OPEN_STATES: ReadonlySet<BaseState> = new Set(
  BASE_STATES.filter((s) => s !== 'NOT_CONNECTED' && s !== 'PORT_REQUEST' && s !== 'OPENING'),
);
