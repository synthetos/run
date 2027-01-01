/** The data of the one lift to Safe Z after Stop job (SAFETY §4.4a Safe Z, H93). */

/** One board and build that passed the bench checks, with the time measured there. */
export interface LiftBuild {
  readonly hv: number;
  readonly fb: number;
  /** The exact build, as the board reports it; null when it reports none. */
  readonly fbs: string | null;
  /** The longest time measured on the bench from the last closing answer to the write of the lift, ms. */
  readonly worstMs: number;
}

export interface LiftConfig {
  /** Default `LIFT_BUILDS` (eligibility.ts). */
  readonly liftBuilds?: readonly LiftBuild[];
}

/** Automatic: 1 mm below the top of Z travel. A number of `z`: machine mm. */
export type LiftChoice = 'automatic' | 'off' | { readonly z: number };

/** The person's choice for this board and machine profile on one link. A newer one replaces it. */
export interface LiftSetting {
  readonly epoch: number;
  readonly board: string;
  readonly profile: string;
  readonly revision: number;
  readonly sequence: number;
  readonly choice: LiftChoice;
}

export type LiftSettingEvent = { readonly type: 'liftSetting' } & LiftSetting;

/** What a job's lift depends on, fixed when the job starts. */
export interface LiftBinding {
  readonly setting: LiftSetting;
  readonly build: LiftBuild;
  /** Machine Z, mm. */
  readonly target: number;
  /** The Z travel it was checked against, mm. */
  readonly travel: { readonly min: number; readonly max: number };
  /** How far each end may be off as printed: more when the board printed inches. */
  readonly slack: number;
}

/**
 * Where Stop job was pressed: this worker's own page, a paired phone, or another tab, with the time from the press to
 * its receipt on this computer's clock. Without it no lift follows.
 */
export type StopOrigin = 'page' | 'phone' | { readonly tabAgeMs: number };

/** `press` is the same for every copy of one press. */
export interface StopSource {
  readonly origin: StopOrigin;
  readonly press?: string;
}

/**
 * A run's one chance to lift. `armed`: the job runs, no stop yet; `reportAt` is when the board last sent a status
 * report in this run. `open`: its first Stop job may be followed by the lift; it was pressed at `at` as `press`, and
 * `tick` is when the timer last ran since (doubt.ts). `closed`: used, lost or never there; nothing opens it again.
 */
export type LiftChance =
  | { readonly state: 'armed'; readonly bound: LiftBinding; readonly reportAt?: number }
  | { readonly state: 'open'; readonly bound: LiftBinding; readonly at: number; readonly tick: number; readonly press?: string }
  | { readonly state: 'closed'; readonly why: LiftClosed };

export type LiftClosed =
  /** At Start there was no height that could be trusted. */
  | 'noTarget'
  /** The stop is one that never lifts. */
  | 'thisStop'
  /** Another press came after the Stop job. */
  | 'pressedAgain'
  /** The setting, the board or the link is no longer the one the job started with. */
  | 'changed'
  /** An alarm, a fault or any other overlay. */
  | 'notClear'
  /** The job ended without a Stop job. */
  | 'ended'
  /** This program did not run for a while. */
  | 'slept'
  /** After the queue was cleared the board said something that does not fit. */
  | 'disturbed'
  /** After the stop a fact was missing, or not in time. Nothing moved. */
  | 'unavailable'
  /** Z was at the height or above it. Nothing moved. */
  | 'atHeight'
  /** The one move is written; how it ends is not known yet. */
  | 'lifting'
  /** Z is at the height, as read from the board. */
  | 'reached'
  /** A press stopped the move. */
  | 'interrupted'
  /** The move was written, and the board did not show it as asked. */
  | 'notVerified';

export type Position = Readonly<Partial<Record<string, unknown>>>;

/** The one move of a lift. */
export interface LiftMove {
  readonly line: string;
  readonly target: number;
  /** Its travel time at the board's rapid speed. */
  readonly ms: number;
  /** The machine position it starts from; every axis but Z must keep it. */
  readonly before: Position;
}

/** A lift under way (sequence.ts). */
export interface LiftRun {
  readonly step: 'rest' | 'read' | 'prepare' | 'confirm' | 'move' | 'settle' | 'verify' | 'restore';
  /** When the last closing answer of the stop came. */
  readonly since: number;
  /** From `confirm` on: when `G90 G21` was answered. */
  readonly prepared?: number;
  /** The present step must be over by then. */
  readonly until: number;
  /** From `prepare` on. */
  readonly move?: LiftMove;
  /** `restore` only: how the lift ended. */
  readonly outcome?: LiftClosed;
  /** Pause ended it: spindle and coolant are left alone. */
  readonly paused?: true;
}

export interface LiftContext {
  /** `phase` `lift` only. */
  readonly lift?: LiftRun;
}
