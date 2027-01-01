import type { MachineClass } from '@synthetos/protocol';
import type { UsedZeros } from '@synthetos/safety';
import type { LiftSetting } from './stopLift/types.ts';

/** Live values from status reports and reads (the DRO and state band source). */
export interface LiveState {
  readonly jogRead?: { readonly axes: readonly ('x' | 'y' | 'z' | 'a')[]; readonly pending: boolean; readonly received?: readonly string[] };
  readonly manualDirection?: 'cw' | 'ccw' | 'checkingOff';
  readonly reportedDirection?: 'cw' | 'ccw' | 'unknown';
  /** EN may report the search endpoint instead of the stop position after hold. */
  /** Display evidence only. Never used to authorise a move or establish rest. */
  readonly searchStill?: { readonly since: number; readonly confirmed: boolean };
  /** Exists only for an alarm witnessed during a search on this connection. */
  readonly homeAlarm?: 'clearable' | 'clearing' | 'answered' | 'failed';
  readonly interruptedHome?: readonly ('x' | 'y' | 'z' | 'a')[];
  /** This board's last job was cut off (Run's own record, cutJob.ts). Until the position is established again. */
  readonly interruptedJob?: true;
  /** Positive evidence for the warning display only. Re-established only by a complete idle push. */
  readonly outputsOff?: boolean;
  readonly outputsRevokedAt?: number;
  readonly mpoAt?: number;
  /** Reset on motion entry. Replies to polls do not establish a pushed status. */
  readonly pushedInMotion?: boolean;
  /** Last line received at rest, for display age only. */
  readonly lastRestAt?: number;
  readonly posAt?: number;
  readonly xyzAt?: number;
  /** Lost travel reply. Keep the outcome separate from the stop warning until a fresh position is verified. */
  readonly positionWarning?: string;
  readonly pairedAxes?: readonly ('x' | 'y' | 'z')[];
  /** Endpoints omitted from the final status, retained across a read attempt. */
  readonly missingAxes?: readonly string[];
  readonly awaitingAxes?: readonly ('x' | 'y' | 'z' | 'a')[] | 'read' | 'requested' | 'retry';
  readonly stat?: number;
  readonly machineClass?: MachineClass;
  readonly hold?: number;
  readonly vel?: number;
  readonly qr?: number;
  /** Flow control mode, read once in READING (0 off, 1 XON/XOFF, 2 RTS/CTS). */
  readonly ex?: number;
  readonly line?: number;
  /** Commanded feed rate (`feed` in a status report), in the board's units per minute, as reported. */
  readonly feed?: number;
  /** The active tool number (`tool` in a status report), as reported; never inferred from G-code. */
  readonly tool?: number;
  /**
   * Spindle and coolant readouts (edge-next `spe`, `spc`, `spd`, `sps`, `cof`, `com`), as reported, when the
   * board's status list carries them. DISPLAY ONLY: they report the outputs as last driven, each field is
   * sampled on its own, and an M5/M9/M30 queued behind a move reads "on" until it runs. Nothing that decides
   * a write, a stop or an overlay may read them (SAFETY §4.4).
   */
  /** Spindle enabled: 1 on, 0 off. */
  readonly spe?: number;
  /** Spindle control: 0 off, 1 CW, 2 CCW. */
  readonly spc?: number;
  /** Direction last driven: 0 CW, 1 CCW (kept while off). */
  readonly spd?: number;
  /** Speed in use after the clamp: commanded, never measured (TinyG has no speed sensor). */
  readonly sps?: number;
  /** Flood coolant output: 1 on, 0 off. */
  readonly cof?: number;
  /** Mist coolant output: 1 on, 0 off. */
  readonly com?: number;
  /**
   * The keys of the full status report the board sent in answer to `{sr:null}`: the fields its status list
   * carries. Undefined until that answer arrives. Updated by the read-back after the session set the list.
   */
  readonly srList?: readonly string[];
  /** Overall homing state (`home`, read at connect and after homing): 1 homed. Shown, and decides W34. */
  readonly home?: number;
  /** Active coordinate system (`coor`): 1 = G54 .. 6 = G59, 0 = G53. */
  readonly coor?: number;
  /** Distance mode (`dist`): 0 absolute (G90), 1 incremental (G91). */
  readonly dist?: number;
  /** Work position (`posx`..`posc`) and machine position (`mpox`..`mpoc`), as reported. */
  readonly pos: Readonly<Partial<Record<Axis, number>>>;
  readonly mpo: Readonly<Partial<Record<Axis, number>>>;
  readonly unit?: number;
  readonly lastRxAt?: number;
}

export type Axis = 'x' | 'y' | 'z' | 'a' | 'b' | 'c';

export interface Identity {
  readonly fb?: number;
  readonly fv?: number;
  readonly hp?: number | string;
  readonly hv?: number | string;
  readonly id?: string;
  readonly fbs?: string;
}

/** What this browser kept per board id, handed to Connect: a search, a job or a session it never saw end. */
export interface InterruptedRecords {
  readonly interruptedHomes?: ReadonlyMap<string, readonly ('x' | 'y' | 'z' | 'a')[]> | undefined;
  readonly interruptedJobs?: InterruptedJobs | undefined;
  /** After a reload, when every unfinished session names its board (reloadCheck.ts). */
  readonly previousBoards?: readonly string[] | undefined;
  /** Pairs of a board in `previousBoards` and a board settled since: for the second one, the first one's markers count as absent. */
  readonly settledBoards?: SettledBoards | undefined;
  /** The saved work zeros that were still to be set again (openZeros.ts). */
  readonly zeroRecords?: ReadonlyMap<string, ZeroRecord> | undefined;
}

/** With how the board rested, when the fault of that job was acknowledged and the question after it is still open. */
export type InterruptedJobs = ReadonlyMap<string, RestNote | null>;

/** A board at rest (restNote.ts): its machine position, and its running time then. */
export interface RestNote extends RunningTime {
  readonly mpo: LiveState['mpo'];
}

export type SettledBoards =readonly (readonly [marked: string, settled: string])[];

/** Something about a saved work zero, by system (1 = G54 .. 6 = G59) and axis. */
export type ByZero<T> = Readonly<Record<number, Readonly<Partial<Record<ZeroAxis, T>>>>>;
/**
 * The saved work zeros that may stand somewhere else now, and why: the board restarted, or the position was in doubt
 * and no restart was seen; or it was set under a G92, in a job that has ended (zeroUnderG92.ts).
 */
export type OpenZeros = ByZero<'restart' | 'doubt' | 'g92'>;

/** The zeros that were set under a G92 on their axis, or may have been (zeroUnderG92.ts). */
export type Shifted = ByZero<true> | undefined;

/** The board had been on for `up` seconds at `at`, ms of the session's clock. */
export interface RunningTime { readonly up: number; readonly at: number }

interface ZeroState {
  readonly zeros: OpenZeros;
  /** Those that were set while their axis was homed by its switch. */
  readonly switchZeros: ByZero<true>;
  readonly shifted?: Shifted;
  /** The axes the board now counts from their switches. */
  readonly frame: readonly ZeroAxis[];
  /** The axes that were inhibited since their position was last established (inhibitedAxes.ts). */
  readonly inhibited?: readonly Axis[] | undefined;
}

/** Kept per board, for every page of this browser. */
export interface ZeroRecord extends ZeroState {
  /** The last look at its running time: whether it restarted since. */
  readonly look?: RunningTime | undefined;
}

/** The work zeros a checked file takes its places from: these must be right before Start (zeroBlock.ts). */
export interface ZeroReport {
  readonly zeros?: readonly UsedZeros[];
}

/** The restore after an update is over (positionVerify `forRestore`). */
export interface RestoreEnded { readonly type: 'restoreEnded'; readonly epoch: number }

/** What is known of the board's position count (positionCount.ts). */
export interface PositionCount extends ZeroState {
  /** The board, and its running time in seconds as read at `at` on connection `epoch`. */
  readonly id?: string | undefined;
  readonly up?: number | undefined;
  readonly at?: number;
  readonly epoch?: number;
  /** The connection on which the browser's record of this board was taken over, once. */
  readonly recalled?: number | undefined;
  /** The last look at the running time in that record, until it is read on this connection. */
  readonly seen?: RunningTime | undefined;
  /** The machine position as last verified at rest on this connection, until the next move. */
  readonly rest?: LiveState['mpo'] | undefined;
  /** `pending`: a position check began and the count is not proven yet; `refused`: it is not, or cannot be. */
  readonly check?: 'pending' | 'refused' | undefined;
  /** A silence has ended: the running time is read before anything starts (afterSilence.ts). `again`: refused once. */
  readonly look?: true | 'again' | undefined;
}

/** What the session keeps for one connection. */
export interface ConnectionMemory extends InterruptedRecords {
  /** The person's choice for the lift after Stop job (stopLift/chance.ts). Without one there is no lift. */
  readonly liftSetting?: LiftSetting | undefined;
  /** The homing reads of the last READING pass, for the reload check and the position count. */
  readonly homingFlags?: { readonly home?: unknown; readonly hom?: unknown } | undefined;
  /** Whether the board's position count is unbroken since Run last trusted it (positionCount.ts). */
  readonly positionCount: PositionCount;
  /** Stop job or Spindle off came while the board was identified or read: the rest of the stop follows, once (stopWish.ts). */
  readonly stopWanted?: boolean;
  /** This connection has sent a job line: from now on an answer that holds only `n` is one of its own (answers.ts). */
  readonly jobLineSent?: boolean;
  /**
   * The second identification after an unexpected response (secondTry.ts): `open` for a short time after the first one
   * ended without a board type, `held` or `running` (after a `!` or not), or ruled out.
   */
  readonly secondTry?: 'open' | 'held' | 'running' | 'never';
  /** The bootloader check on this port ended without the board's answer to its `S`: it may still come, once (checkAnswer.ts). */
  readonly checkAnswerOwed?: boolean;
  /** The end of the last job on this connection: work offsets read before it may be old (zeroReads.ts). */
  readonly offsetsDue?: number;
  /** How many of the reads after that job got no answer. */
  readonly offsetsMissed?: number;
  /** When the last of them was given up. */
  readonly offsetsMissedAt?: number;
  /** The M5 and M9 of a stop or a press that the board has not taken (outputsDropped.ts). For the words only. */
  readonly offOwed?: readonly OffLine[];
  /** Zeros the board has yet to save (offsetSave.ts). Forgotten at a restart of the board. */
  readonly offsetSave?: OffsetSave | undefined;
}

/** `phase`: waiting for the save to begin (`silence`), or to be over (`save`). Without it the board is not at rest. */
export interface OffsetSave {
  /** As `54x`. */
  readonly values: readonly string[];
  readonly phase?: 'silence' | 'save';
  /** The one zero line Run has sent at rest, and the realtime bytes sent before it. */
  readonly alone?: { readonly line: string; readonly realtime: number };
}

/** Spindle off and coolant off. */
export type OffLine = 'M5' | 'M9';

export type ZeroAxis = 'x' | 'y' | 'z' | 'a';
export type WorkZeros = Readonly<Record<number, Readonly<Partial<Record<ZeroAxis, number>>>>>;

export interface ConnectionNotices {
  readonly previousLiveSession?: true;
  readonly reloadBoard?: 'same' | 'different';
  /** Home, Set position or the answer about an earlier session settled the position: this board's earlier markers go. */
  readonly positionSettled?: true;
  /** Independent of the interrupted search record, e.g. after a reset. */
  readonly positionCheckRequired?: true;
  readonly recoveredSearch?: { readonly at: number };
  /** The work zeros this connection set and read back, by system and axis (workZeros.ts). For the words only. */
  readonly workZeros?: WorkZeros;
  /** The last connect attempt failed before the port opened. */
  readonly connectFailed?: { readonly code: 'unavailable' | 'open-failed'; readonly reason: string };
}
