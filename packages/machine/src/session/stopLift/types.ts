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
}

/** Who pressed Stop job. Without it no lift follows. */
export type StopOrigin = 'page';

/**
 * A run's one chance to lift. `armed`: the job runs, no stop yet. `open`: its first Stop job may be followed by the
 * lift. `closed`: used, lost or never there; nothing opens it again.
 */
export type LiftChance =
  | { readonly state: 'armed'; readonly bound: LiftBinding }
  | { readonly state: 'open'; readonly bound: LiftBinding; readonly at: number }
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
  | 'ended';
