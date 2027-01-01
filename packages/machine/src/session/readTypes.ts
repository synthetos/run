import type { Banner, JsonValue, ProbeKey, Response } from '@synthetos/protocol';
import type { Intent } from '@synthetos/safety';
import type { LiveState } from './liveState.ts';

/** A value read by a request, with the footer status it came with. */
export interface ReadValue {
  readonly feedCheck?: { readonly at: number };
  readonly travelUnit?: number;
  /** On `pos`: the machine position read just before and just after it, the same both times (restOffset.ts). */
  readonly machine?: JsonValue | null;
  readonly value: JsonValue | null;
  readonly status: number;
  readonly at: number;
}

/** The position reads since the last line that could change the offset or the position (restOffset.ts). */
export interface PositionReads {
  readonly restReads?: { readonly mpo: ReadValue; readonly pos?: ReadValue };
}

export type ChangeNotice = { readonly workZero?: { readonly x:number; readonly y:number; readonly z:number }; readonly unverified?: true; /** Nothing of the press was written. It goes with the next press. */ readonly unsent?: true; /** A zero that was read back: the page is told no more of it once it is open again (zeroUnderG92.ts). */ readonly zeroed?: ChangeReceipt['zeroed']; readonly kind: 'done' | 'refused' | 'failed' | 'pending'; readonly text: string; readonly at: number };

/** Why a read is in flight. */
/** `liveness`: the watchdog's proof-of-life GET where ENQ is not available (SAFETY §4.2). */
/**
 * `poll`: a polled read of the motion layer (SAFETY §4.2, §4.5b). `motion`: a motion line (Phase 2), never a GET.
 * Settings writes (SAFETY §4.6, amendment 2026-11-02): `gate` is a polled read of the idle gate right before a
 * write, `setting` is the write itself (`{"<key>":<value>}`), `readback` reads the key back.
 */
/**
 * Push-driven state (amendment 2026-11-02): `seed` is the full state read once after identification and the
 * single read-back after run changed a value (set zero, G92, G28.3, a coordinate system, homing); `report` is
 * one line of the status-report configuration (a write, or its read-back GET).
 */
/**
 * Phase 3 jobs (SAFETY §4.4a): `job` is one line of the running job (data, many may be owed at once in line
 * mode), `jobPrep` a read taken when a job is loaded (the board's limits, offsets and modes for the sanitiser),
 * `lineMode` the line-mode read, write or read-back (`rxm`, H77), `jobRuntime` a RAM-only `rt` line of the job
 * (the job flag, the feed-limit window).
 */
export type ReadPurpose =
  | 'splice'
  | 'probe'
  | 'reading'
  | 'request'
  | 'verify'
  | 'liveness'
  | 'poll'
  | 'motion'
  | 'gate'
  | 'setting'
  | 'readback'
  | 'seed'
  | 'report'
  | 'job'
  | 'jobPrep'
  | 'lineMode'
  | 'jobRuntime'
  /** The firmware update (SAFETY §4.8 as amended 2026-11-03): the idle gate before `{"boot":1}`, and that line. */
  | 'bootGate'
  | 'boot'
  /** OD-14: a setting the session needs to read the board at all (`{jv:4}` when GETs answer empty), written once at connect. */
  | 'normalize'
  /** Probe Z (SAFETY §4.5c): its settings reads, the input poll, its own lines (with `line`) and the zero's read-back. */
  | 'probeZ'
  /** `unit` and `dist` read before run changes them, so the modes put back are the board's own (modes.ts). */
  | 'modes';

/** Who a `modes` read is for: a jog, go to zero or Stop job (`motion`), the probe, or a job's tool change. */
export type ModesOwner = 'motion' | 'probe' | 'toolChange';

/** What runs when the last read-back of a change has been answered. `typedCheck`: a typed move's check reads are in (H91). `lift`: on every read of the lift after Stop job. */
export type FollowUp = 'homed' | 'positionSet' | 'typedCheck' | 'lift';

/** What the read-back must hold: `value` in `token`, for a group on each of `axes` (absent: on all it has). */
export interface ChangeExpectation {
  readonly token: string;
  readonly axes?: readonly string[];
  readonly value: number;
  /** This too. */
  readonly and?: ChangeExpectation;
}

export interface ChangeReceipt {
  /** When the change got no answer, or took a G92 off first: it is done only if the read-back shows this. Null: no read can. */
  readonly expected?: ChangeExpectation | null;
  /** A Zero: the system it writes (1 = G54 .. 6 = G59) and its axes. */
  readonly zeroed?: { readonly system: number; readonly axes: readonly string[] };
  /** The same, only when that system is the active one. */
  readonly settingWorkZero?: { readonly system: number; readonly axes: readonly string[] };
  /** A Set machine position: its axes, whose step counts the board took from the new position. */
  readonly positioned?: readonly string[];
  readonly settingTemporary?: boolean;
  readonly temporaryBefore?: ReadValue | undefined;
  readonly pending: ChangeNotice;
  readonly tokens: readonly string[];
  readonly text: string;
  readonly epoch: number;
}

/** Which poll cycle a read or a record belongs to (none: not a read of a cycle). Answers of two cycles never make up one. */
export interface OfCycle {
  readonly cycle?: number | undefined;
}

export interface PendingRead extends OfCycle {
  /** Local proof that this mfo request was queued after the last override answer or job end. */
  readonly feedCheck?: { readonly at: number };
  /** One of the reads after a job (jobOffsets.ts): a press goes before it (afterJobReads.ts). */
  readonly afterJob?: true;
  /** Shared only by a jog and its first piece, including while a stop awaits the answer. */
  readonly firstJogPiece?: object;
  /** Queue time, only on travel lines belonging to a phone hold. */
  readonly phonePieceAt?: number;
  /** Capacity only, never evidence of rest. */
  readonly phoneCapacity?: true;
  readonly jogStart?: true;
  readonly jogTravel?: boolean;
  /** Local identity retained when a queued output-off line becomes the active write. */
  readonly offWrite?: object;
  /** A spindle start: the direction reserved before it (null: none), put back if the line is never written. */
  readonly directionBefore?: LiveState['manualDirection'] | null;
  readonly receipt?: ChangeReceipt;
  readonly token: string;
  readonly purpose: ReadPurpose;
  /** `motion` only: the exact line (without LF), checked again by the motion write gate. */
  readonly line?: string;
  /** `motion` only: the allow-matrix intent the line is checked against when it is written. */
  readonly intent?: Intent;
  /** The value of a `setting` line. */
  readonly value?: number;
  /** `seed` only: run after this read is answered (the last read-back of a homing or G28.3). */
  readonly then?: FollowUp;
  /** `job` only: the index of the job line. */
  readonly index?: number;
  /** `modes` only: where the answer is kept. */
  readonly modesFor?: ModesOwner;
  /** `request` of `mpo` only: where the job stopped at a tool change, read at rest (stopPosition.ts). */
  readonly stopPosition?: true;
  /** A G-code line behind one that was given up: the polls that settle the older one were asked for (owedLines.ts). */
  readonly settled?: true;
}

/** Progress of the capability probe (PN §2.3). */
export interface ProbeProgress {
  readonly motionReported?: true;
  /** Reports of motion stopped the questions; after a Stop job they go on once the hold is reported (stopWish.ts). */
  readonly stoppedByMotion?: true;
  /** They go on: Stop job was pressed and the board reported the hold. */
  readonly askAfterStop?: true;
  /** Index into `PROBE_STEPS` of the next GET to send. */
  readonly next: number;
  readonly answers: readonly (readonly [ProbeKey, Response])[];
  readonly banner: Banner | undefined;
  /** The single `{sr:null}` repeat after an error answer has been used (PN §2.3 step 0). */
  readonly spliceRetried: boolean;
  /** A boot banner arrived: waiting for the board to settle before the probe restarts. */
  readonly settling: 'none' | 'boot' | 'ready';
  readonly restarts: number;
  /** Lines read before the first answer on this link: a previous program's unread output, discarded (H49 amendment 2026-11-03). */
  readonly backlog: number;
  /** Display hint only. Never identity or permission to send another probe. */
  readonly legacySyntax?: true;
  /** OD-14: `{jv:4}` was written on this link because GETs answered empty (once per link), and whether it is in flight. */
  readonly normalized: boolean;
  readonly normalizing: boolean;
}

export interface FaultNotices {
  /** Why the last `ackFault` did not complete (it stays latched). */
  readonly ackFaultRefused?: string;
  readonly limitHit?: string;
  /** Descent during this alarm only. Null means the probe reported no distance. */
  readonly probeNoContact?: number | null;
}

/** A full stop that runs under the FAULT of a changed footer: that footer, which the answers of the stop carry (faultStop.ts). */
export interface StopUnderFault {
  readonly footer?: Response['footer']['rev'];
}

/** An answer the board still owes, oldest first (the board answers lines in order). */
export interface Expected extends PendingRead {
  /**
   * Its answer timed out. A late answer may still arrive and is then
   * consumed; if a later line's answer arrives first, this one is dropped
   * as lost.
   */
  readonly late: boolean;
  /** A late G-code line: complete polls at rest since, in a row. The second one drops it as lost (owedLines.ts). */
  readonly restPolls?: number;
  /** When it was written (a job line has none: it has no answer timer). */
  readonly writtenAt?: number;
  /** The next read of a Stop job may go out before this one is answered (stopReads.ts). Its answer still counts. */
  readonly passed?: true;
  /** A timed-out move or closing line which needs a verified stop barrier. */
  readonly stopBarrier?: true;
}

export interface MotionRecovery {
  /** Only a confirmed flush can retire a missing travel answer. Never report success. */
  readonly lostAnswer?: true;
}
