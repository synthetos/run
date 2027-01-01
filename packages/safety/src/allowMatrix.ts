/**
 * The allow-matrix (ROADMAP P0-10, SAFETY §4.1, §3; T-S3, T-S58, T-S62).
 *
 * A declarative table over base state × overlay × intent. `allowed()`
 * answers the state-level question for every cell; the machine session adds
 * the per-intent context gates that are not state (facts, freshness, the
 * controlling tab, confirmations) when those intents arrive in later phases.
 *
 * The normative rule of SAFETY §4.1 overrides every row: Feedhold, Stop job
 * and Spindle/coolant off now are allowed in every state and every overlay in
 * which the port is open, and nothing here gates them on facts, profiles,
 * auth, the advisory, the wake lock, page visibility or the release.
 *
 * Phase 0 (this release) opens no port, so every motion, write and connect
 * intent is denied with "not available in this release" (ROADMAP P0-10).
 * The state-level rules below are already the full design, and the tests
 * run them with every release gate open too, so turning a gate on later
 * cannot weaken them unnoticed.
 *
 * Account and cloud state are not part of the statechart (SAFETY §3): the
 * cloud intents appear here only so that "denied while LIVE" is decided in
 * the same table and generated test (RUN_PLAN §5.5, T-S58). Changes to allowMatrix.ts,
 * matrixPolicy.ts and matrixStates.ts need owner review (CODEOWNERS).
 */

import { BASE_STATES, CURRENT_RELEASE, OVERLAYS, PORT_OPEN_STATES, type BaseState, type Decision, type Intent, type IntentKind, type MatrixSnapshot, type Overlay, type Release } from './matrixStates.ts';
import { decide, type Row } from './matrixPolicy.ts';
export * from './matrixStates.ts';

const IDLE: readonly BaseState[] = ['IDLE_UNHOMED', 'IDLE_HOMED'];

/** States in which a job is active: no new job, no library download, no disconnect (SAFETY §4.1 Load job). */
const JOB_ACTIVE: readonly BaseState[] = [
  'PREAMBLE',
  'RUNNING',
  'HOLD_REQUESTED',
  'HELD',
  'BARRIER_DRAINING',
  'PROGRAM_PAUSED',
  'END_HOLDBACK',
  'STOPPING_JOB',
];

/** Sync pauses here (SAFETY §4.1 Cloud sync, T-S59), and in the transitions into and out of them. */
const SYNC_PAUSED: readonly BaseState[] = ['PREAMBLE', 'RUNNING', 'HOLD_REQUESTED', 'HELD', 'BARRIER_DRAINING', 'END_HOLDBACK', 'STOPPING_JOB'];

const ALL_STATES: readonly BaseState[] = BASE_STATES;
const PORT_OPEN: readonly BaseState[] = [...PORT_OPEN_STATES];
const PORT_OPEN_NOT_BOOTLOADER: readonly BaseState[] = PORT_OPEN.filter((s) => s !== 'BOOTLOADER_MODE');

const PORT_OVERLAYS: readonly Overlay[] = ['FAULT', 'ORPHANED_MOTION', 'UNKNOWN', 'STALE', 'READ_ONLY', 'NEEDS_REVIEW'];

const stopRow = (citation: string): Row => ({
  kind: 'stop',
  states: PORT_OPEN,
  overlays: PORT_OVERLAYS,
  denied: { reason: 'No serial port is open, so nothing can be sent to the controller.', remedy: 'Use your E-stop.' },
  citation,
});

const NOT_IDLE = { reason: 'Only allowed while the machine is idle.', remedy: 'Wait until the machine is idle.' };
const LIVE = {
  reason: 'Not allowed while a machine is connected.',
  remedy: 'Disconnect the machine first.',
};

/** The matrix. Every intent has exactly one row (the generated test checks it). */
const MATRIX: Readonly<Record<Intent, Row>> = Object.freeze({
  feedhold: stopRow('SAFETY §4.1 normative rule; Feedhold row'),
  stopJob: stopRow('SAFETY §4.1 normative rule; Stop job row'),
  postStopLift: {
    kind: 'motion',
    states: ['STOPPING_JOB'],
    overlays: [],
    denied: { reason: 'Safe Z lift unavailable.', remedy: 'Check clearance before restarting.' },
    citation: 'SAFETY §4.1 Post-stop lift row and §4.4a Safe Z',
  },
  spindleOffNow: stopRow('SAFETY §4.1 normative rule; Spindle/coolant off now row'),
  read: {
    kind: 'read',
    states: PORT_OPEN_NOT_BOOTLOADER,
    overlays: PORT_OVERLAYS,
    denied: { reason: 'Reads need an open port and are never sent to the bootloader.', remedy: 'Connect, or leave bootloader mode.' },
    citation: 'SAFETY §4.1 Read row',
  },
  enq: {
    kind: 'read',
    states: PORT_OPEN_NOT_BOOTLOADER,
    overlays: PORT_OVERLAYS,
    denied: { reason: 'The liveness probe needs an open port and is never sent to the bootloader.', remedy: 'Connect, or leave bootloader mode.' },
    citation: 'SAFETY §4.1 Liveness probe row; T-S24b',
  },
  resetController: {
    kind: 'write',
    states: PORT_OPEN_NOT_BOOTLOADER,
    overlays: PORT_OVERLAYS,
    denied: { reason: 'Reset controller is never sent to the bootloader and needs an open port.', remedy: 'Use the reset button on the board.' },
    citation: 'SAFETY §4.1 Reset controller row; §3 ^X rule',
  },
  ackFault: {
    kind: 'recovery',
    states: PORT_OPEN,
    overlays: PORT_OVERLAYS,
    requires: 'FAULT',
    denied: { reason: 'There is no fault to acknowledge here.', remedy: 'Nothing to do.' },
    citation: 'SAFETY §3 FAULT exits',
  },
  acknowledgeLost: {
    kind: 'session',
    states: ALL_STATES,
    overlays: [...OVERLAYS],
    requires: 'LOST',
    denied: { reason: 'The connection is not lost.', remedy: 'Nothing to do.' },
    citation: 'SAFETY §3 LOST overlay',
  },
  // NEEDS_REVIEW (amended 2026-11-03): after a firmware update the board restarted (UNKNOWN) and its settings differ
  // from this computer's reference (NEEDS_REVIEW); the restore needs UNKNOWN cleared, and confirming moves nothing.
  positionVerify: {
    kind: 'session',
    states: ['CONNECTED_UNKNOWN'],
    overlays: ['UNKNOWN', 'NEEDS_REVIEW'],
    denied: { reason: 'Position verification is only offered while the position is untrusted.', remedy: 'Nothing to do.' },
    citation: 'SAFETY §3 CONNECTED_UNKNOWN; §4.1 Anything else row',
  },
  keepBoardSettings: {
    kind: 'session',
    states: PORT_OPEN_NOT_BOOTLOADER,
    overlays: ['NEEDS_REVIEW'],
    requires: 'NEEDS_REVIEW',
    denied: { reason: 'There is no settings difference to resolve.', remedy: 'Nothing to do.' },
    citation: 'SAFETY §4.1 Anything else row (NEEDS_REVIEW), C23, T-S70',
  },
  // JOGGING: the next short step of the jog already running (a hold-jog or a long step fed in pieces, §4.5b).
  // The session itself refuses to START a jog unless the base state is idle.
  // PROGRAM_PAUSED (Phase 3): jogging to the change position during a manual tool change; the session allows it only then.
  jog: { kind: 'motion', states: [...IDLE, 'JOGGING', 'PROGRAM_PAUSED'], overlays: [], denied: NOT_IDLE, citation: 'SAFETY §4.1 Jog row; §4.5b; §4.4a tool change' },
  goToZero: { kind: 'motion', states: [...IDLE, 'JOGGING'], overlays: [], denied: NOT_IDLE, citation: 'SAFETY §4.1 Jog row; §4.5b Go to zero' },
  clearAlarm: {
    kind: 'motion',
    states: ['ALARM'],
    overlays: ['UNKNOWN'],
    denied: { reason: 'There is no alarm to clear.', remedy: 'Nothing to do.' },
    citation: 'SAFETY §3 From ALARM (C13); §4.1 Anything else row; §4.5b',
  },
  // OD-19: written right after the clear was answered with status 0, before or after the polls move the base to idle.
  alarmRestore: {
    kind: 'motion',
    states: ['ALARM', ...IDLE],
    overlays: [],
    denied: { reason: 'Only after a Clear alarm.', remedy: 'Nothing to do.' },
    citation: 'SAFETY §4.5b Clear alarm (OD-19, 2026-11-08)',
  },
  // HOMING: the G28.2 line of the homing just started is written after the base moved to HOMING (as JOGGING
  // for the jog row). The session itself refuses to START homing unless idle or CONNECTED_UNKNOWN.
  home: {
    kind: 'motion',
    states: [...IDLE, 'CONNECTED_UNKNOWN', 'HOMING'],
    overlays: ['UNKNOWN'],
    denied: NOT_IDLE,
    citation: 'SAFETY §4.1 Home row; normative rule (denied under FAULT, STALE and ORPHANED_MOTION); amendment 2026-11-02',
  },
  // G28.3 is a way out of UNKNOWN for a machine without homing switches (amendment 2026-11-02, H67), so UNKNOWN allows it.
  setMachinePosition: {
    kind: 'motion',
    states: [...IDLE, 'CONNECTED_UNKNOWN'],
    overlays: ['UNKNOWN'],
    denied: NOT_IDLE,
    citation: 'SAFETY §4.5b Set machine position (amendment 2026-11-02); H67; C26',
  },
  tempOffset: { kind: 'motion', states: IDLE, overlays: [], denied: NOT_IDLE, citation: 'SAFETY §4.5b Temporary offset (amendment 2026-11-02); H68; C27, C28' },
  selectCoordSystem: { kind: 'motion', states: IDLE, overlays: [], denied: NOT_IDLE, citation: 'SAFETY §4.5b Work coordinate system (amendment 2026-11-02); C29' },
  // JOGGING: the probe's own lines and reads, written after its start moved the base to JOGGING (as for the jog row).
  // The session itself starts the touch test and the probe only from idle, with the §4.5c preconditions.
  probeZ: { kind: 'motion', states: [...IDLE, 'JOGGING'], overlays: [], denied: NOT_IDLE, citation: 'SAFETY §4.5c Probe Z (owner 2026-11-07); H90' },
  // Writes nothing: "The plate is off" must work whatever the connection is doing, or Start job and Spindle on stay refused.
  probeZClose: {
    kind: 'session',
    states: ALL_STATES,
    overlays: [...OVERLAYS],
    denied: { reason: 'There is no probe to close.', remedy: 'Nothing to do.' },
    citation: 'SAFETY §4.5c After (Probe Z, H90)',
  },
  // Moves nothing: allowed with an untrusted position (UNKNOWN) and a settings drift (NEEDS_REVIEW). Never under
  // READ_ONLY (an unapproved build is never written to), ORPHANED_MOTION, STALE or FAULT, and never in ALARM (the
  // firmware refuses SETs while alarmed; the session configures after the alarm is cleared).
  configureReports: {
    kind: 'reports',
    // IDENTIFYING (OD-14): only `{jv:4}`, when GETs answer empty and the board reported itself at rest; the write
    // policy admits exactly that line, once, while the session is writing it.
    states: [...IDLE, 'CONNECTED_UNKNOWN', 'IDENTIFYING'],
    overlays: ['UNKNOWN', 'NEEDS_REVIEW'],
    denied: { reason: 'Status reports are configured only while the machine is idle.', remedy: 'Wait until the machine is idle.' },
    citation: 'SAFETY §4.2 (amendment 2026-11-02, push-driven state); H64',
  },
  consoleLine: { kind: 'motion', states: IDLE, overlays: [], denied: NOT_IDLE, citation: 'SAFETY §4.1 Console line row' },
  // JOGGING: the typed line is written after its check moved the base to JOGGING (as for the go-to-zero row). The
  // session itself starts a typed move only from idle, with nothing else in motion: never in a job, hold, homing,
  // alarm, tool change (PROGRAM_PAUSED) or another move.
  typedMove: {
    kind: 'motion',
    states: [...IDLE, 'JOGGING'],
    overlays: [],
    denied: { reason: 'Typed moves run only while the machine is idle.', remedy: 'Wait until the machine is idle. Pause and Stop job still work.' },
    citation: 'SAFETY H91 (owner 2026-11-09); docs/design/terminal-typed-moves.md',
  },
  spindleOn: { kind: 'motion', states: IDLE, overlays: [], denied: NOT_IDLE, citation: 'SAFETY §4.1 Manual spindle/coolant on row' },
  // Kind `motion`: setting work zero is part of motion control (P2 in WORKSPACE_FEATURES), not a settings write (§4.5b).
  // PROGRAM_PAUSED (Phase 3): the optional Z re-zero during a manual tool change; the session allows it only then.
  setWorkZero: { kind: 'motion', states: [...IDLE, 'PROGRAM_PAUSED'], overlays: [], denied: NOT_IDLE, citation: 'SAFETY §4.1 Set work zero row; §4.5b; §4.4a tool change' },
  startJob: {
    kind: 'jobs',
    states: IDLE,
    overlays: [],
    denied: { reason: 'A job starts only while the machine is idle, with nothing in the way.', remedy: 'Wait until the machine is idle, and clear any warning first.' },
    citation: 'SAFETY §4.4a Start (Phase 3); §4.1 Start row',
  },
  jobLine: {
    kind: 'jobs',
    states: ['RUNNING'],
    overlays: [],
    denied: { reason: 'Job lines are sent only while the job runs.', remedy: 'Resume the job, or stop it.' },
    citation: 'SAFETY §4.4a streaming (Phase 3); H70, H76',
  },
  jobModes: {
    kind: 'jobs',
    states: ['PREAMBLE'],
    overlays: [],
    denied: { reason: 'The start modes are written only while a job starts.', remedy: 'Nothing to do.' },
    citation: 'SAFETY §4.4a Start: the modes the preview assumes (OD-19, 2026-11-08)',
  },
  lineMode: {
    kind: 'jobs',
    states: [...IDLE, 'CONNECTED_UNKNOWN', 'PREAMBLE'],
    overlays: ['UNKNOWN', 'NEEDS_REVIEW'],
    denied: { reason: 'The line-mode setting is changed only while the machine is idle.', remedy: 'Wait until the machine is idle.' },
    citation: 'SAFETY §4.4a line mode (Phase 3); H77',
  },
  jobRuntime: {
    kind: 'jobs',
    states: [...IDLE, 'PREAMBLE', 'RUNNING', 'HELD', 'PROGRAM_PAUSED'],
    overlays: [],
    denied: { reason: 'The job flag and the feed-limit period are sent only around a job.', remedy: 'Nothing to do.' },
    citation: 'SAFETY §4.4a job flag and feed-limit period (Phase 3); MACHINING_ASSISTANT feed-limit step 3',
  },
  jobBreakpoints: {
    kind: 'session',
    states: PORT_OPEN,
    overlays: PORT_OVERLAYS,
    denied: { reason: 'Breakpoints are kept only while a board is connected.', remedy: 'Connect first.' },
    citation: 'SAFETY §4.4a breakpoints (Phase 3); H75',
  },
  optionalStop: { kind: 'write', states: IDLE, overlays: [], denied: NOT_IDLE, citation: 'SAFETY §4.1 Optional stop row' },
  settingsWrite: {
    kind: 'settings',
    // CONNECTED_UNKNOWN (amendment 2026-11-02): a settings write moves nothing, so an untrusted position
    // does not stop it. The session still proves the board idle with polled reads before every write
    // (stat idle or end, hold 0, vel 0, qr = plannerBlocks), and the UNKNOWN overlay still denies it.
    states: [...IDLE, 'CONNECTED_UNKNOWN'],
    overlays: ['NEEDS_REVIEW'],
    denied: { reason: 'Settings are written only while idle with no job loaded or armed.', remedy: 'Wait until the machine is idle and unload the job.' },
    citation: 'SAFETY §4.1 Settings write row; Anything else row (NEEDS_REVIEW via C19); amendment 2026-11-02',
  },
  applyProfile: {
    kind: 'write',
    states: IDLE,
    overlays: ['NEEDS_REVIEW'],
    denied: { reason: 'A stored profile is applied only while idle with no job loaded or armed.', remedy: 'Wait until the machine is idle and unload the job.' },
    citation: 'SAFETY §4.1 Apply stored profile row',
  },
  // Kind `flash` (amended 2026-11-03): only with the flasher phase switch. READ_ONLY is allowed because an old or
  // unapproved build is exactly what an update replaces (the old-firmware gate); UNKNOWN and NEEDS_REVIEW because
  // entering the bootloader moves nothing. FAULT, LOST, ORPHANED_MOTION and STALE deny it, and so does any state
  // but idle: the session also proves the board at rest with polled reads right before `{"boot":1}`.
  flash: {
    kind: 'flash',
    states: [...IDLE, 'CONNECTED_UNKNOWN'],
    overlays: ['READ_ONLY', 'UNKNOWN', 'NEEDS_REVIEW'],
    denied: { reason: 'Firmware is updated only while the machine is idle, never in an alarm or with motion queued.', remedy: 'Wait until the machine is idle.' },
    citation: 'SAFETY §4.1 Flash row (amended 2026-11-03); §4.8',
  },
  loadJob: {
    kind: 'job',
    states: ALL_STATES.filter((s) => !JOB_ACTIVE.includes(s) && s !== 'BOOTLOADER_MODE'),
    overlays: [],
    denied: { reason: 'A job cannot be loaded while another job is active.', remedy: 'Stop or finish the current job first.' },
    citation: 'SAFETY §4.1 Load job row',
  },
  unloadJob: {
    kind: 'job',
    states: ALL_STATES.filter((s) => !JOB_ACTIVE.includes(s)),
    overlays: [...OVERLAYS],
    denied: { reason: 'A job is running.', remedy: 'Stop or finish it first.' },
    citation: 'SAFETY §4.1 Load job row',
  },
  loadLibraryJob: {
    kind: 'job',
    states: ALL_STATES.filter((s) => !JOB_ACTIVE.includes(s) && s !== 'BOOTLOADER_MODE'),
    overlays: [],
    denied: { reason: 'Library downloads are paused while a job is active.', remedy: 'Stop or finish the current job first.' },
    citation: 'SAFETY §4.1 Load job row (library); H39',
  },
  arm: {
    kind: 'motion',
    states: ['PREFLIGHT_OK'],
    overlays: [],
    denied: { reason: 'A job can be armed only after preflight passes.', remedy: 'Load a job and run preflight.' },
    citation: 'SAFETY §4.1 Arm row',
  },
  start: {
    kind: 'motion',
    states: ['ARMED'],
    overlays: [],
    denied: { reason: 'A job starts only from ARMED.', remedy: 'Arm the job first.' },
    citation: 'SAFETY §4.1 Start row; T-S3',
  },
  resume: {
    kind: 'motion',
    states: ['HELD', 'PROGRAM_PAUSED'],
    overlays: [],
    denied: { reason: 'Resume is only for a held or paused job started in this session.', remedy: 'Use Stop job to end the job.' },
    citation: 'SAFETY §4.1 Resume row',
  },
  connect: {
    kind: 'port',
    states: ['NOT_CONNECTED'],
    overlays: [],
    denied: { reason: 'Already connected.', remedy: 'Disconnect first.' },
    citation: 'SAFETY §3 NOT_CONNECTED',
  },
  disconnect: {
    kind: 'session',
    states: ALL_STATES.filter((s) => s !== 'NOT_CONNECTED' && !JOB_ACTIVE.includes(s) && !['JOGGING', 'HOMING', 'SETTINGS_WRITE', 'BOOTLOADER_MODE'].includes(s)),
    // Under ORPHANED_MOTION too (owner, 2026-11-03, OD-12): closing the port writes nothing and changes nothing on
    // the board; refusing it only kept the user in a session that could do nothing but `!`. The machine is stopped
    // by Stop job, Reset controller or the E-stop, never by a disconnect; the next connect lands in UNKNOWN (H14).
    overlays: ['FAULT', 'UNKNOWN', 'STALE', 'READ_ONLY', 'NEEDS_REVIEW', 'ORPHANED_MOTION'],
    denied: {
      reason: 'Disconnecting now would leave the machine running what it has queued.',
      remedy: 'Use Stop job, or wait for the move or write to finish.',
    },
    citation: 'SAFETY §3 (NOT_CONNECTED only by explicit Disconnect); H1',
  },
  signOut: { kind: 'cloud', states: ['NOT_CONNECTED'], overlays: [], denied: LIVE, citation: 'SAFETY §4.1 Sign out row; T-S58' },
  switchAccount: { kind: 'cloud', states: ['NOT_CONNECTED'], overlays: [], denied: LIVE, citation: 'SAFETY §4.1 Sign out row; T-S58' },
  deleteArmedFile: { kind: 'cloud', states: ['NOT_CONNECTED'], overlays: [], denied: LIVE, citation: 'SAFETY §4.1 Sign out row; T-S58' },
  changeProfile: { kind: 'cloud', states: ['NOT_CONNECTED'], overlays: [], denied: LIVE, citation: 'SAFETY §4.1 Sign out row; T-S58' },
  forgetMachine: {
    kind: 'cloud',
    states: ['NOT_CONNECTED'],
    overlays: [],
    denied: LIVE,
    citation: 'SAFETY §4.1 Destructive device-safety row',
  },
  cloudSync: {
    kind: 'cloud',
    states: ALL_STATES.filter((s) => !SYNC_PAUSED.includes(s)),
    overlays: [...OVERLAYS],
    denied: { reason: 'Sync pauses while a job is running, held, draining or stopping.', remedy: 'Sync resumes on its own afterwards.' },
    citation: 'SAFETY §4.1 Cloud sync row; T-S59',
  },
});

/**
 * Decides one cell. Fails closed: an intent or state the table does not
 * know is denied.
 */
export function allowed(snapshot: MatrixSnapshot, intent: Intent, release: Release = CURRENT_RELEASE): Decision {
  const row = (MATRIX as Readonly<Record<string, Row | undefined>>)[intent];
  return decide(row, snapshot, intent, release);
}

/** The row's kind, for UIs and tests. */
export function intentKind(intent: Intent): IntentKind {
  return MATRIX[intent].kind;
}

/** True when the session is LIVE for the cloud rules: any state except NOT_CONNECTED, or an unacknowledged LOST (SAFETY §4.1). */
export function isLive(snapshot: Pick<MatrixSnapshot, 'base' | 'overlays'>): boolean {
  return snapshot.base !== 'NOT_CONNECTED' || snapshot.overlays.includes('LOST');
}
