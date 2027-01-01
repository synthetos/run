/** The tooltip of the stop button while no machine is connected (ROADMAP P0-05). */
export const STOP_UNAVAILABLE = 'Available when a machine is connected';

/** What the stop controls show (P1-06), from live/mount.ts after hydration. */
export interface StopBarView {
  /** The stop button acts: this tab is LIVE, or another tab of this browser controls (or controlled) a machine. */
  readonly available: boolean;
  /**
   * Something may be moving, held or queued (live/stopControls.ts `mayBeMoving`), or a controlling tab
   * was lost (W29): Pause and Stop job are shown prominently. Quiet otherwise. Never disables them.
   */
  readonly prominent: boolean;
  /**
   * `held`: a report shows the held class (W30 plus W10). After a Pause with no hold reported (SAFETY §4.4
   * step 4, amended 2026-11-02): `pausing` (brief), `pause-no-answer` (none within 2 s), `paused-idle` (the
   * machine was or came to rest, nothing changed).
   */
  readonly outputsOff?: boolean;
  /** Held by the program's own M0 or M1, not by a Pause: while its card's warning (W17) is in sight, the strip has only Resume. */
  readonly programStop?: boolean;
  readonly band: 'held' | 'pausing' | 'pause-no-answer' | 'paused-idle' | null;
  /** A change was on its way to the board at the Pause, or its read-back was: "nothing changed" is not said. */
  readonly changeOut?: boolean;
  /** Stop job would send only `!` now: the held band leaves W10 out, which promises the spindle off. */
  readonly onlyHolds?: boolean;
  /** The last stop request's result, per machine (SAFETY §4.3), and what was asked for. */
  readonly outcome: {
    readonly kind: 'delivered' | 'not-delivered';
    readonly action: 'pause' | 'stopJob' | 'spindleOff';
    readonly machines: readonly { readonly machine: string; readonly delivered: boolean }[];
    /** A delivered Pause pressed while this tab's machine was at rest (OD-6: "nothing changed"). */
    readonly idle?: boolean;
    /** Only `!` went out to this tab's machine: no flush, and nothing was turned off. */
    readonly holdOnly?: boolean;
  } | null;
}

/** A machine lock name as the user reads it: the board id, or "the board" until it has been read (stopChannel.ts). */
export function machineLabel(lockName: string): string {
  return lockName.replace(/^synthetos-machine:(unidentified-.*$)?/, (_, unread?: string) => unread === undefined ? '' : 'the board');
}
