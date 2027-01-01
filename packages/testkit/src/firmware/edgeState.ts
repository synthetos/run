/** Per-device state and peripheral wiring for the edge-next model. */
import '../marker.ts';
import { LiveOverrides, spindleCapped } from './liveOverrides.ts';
import { OverrideWire } from './overrideWire.ts';
import { HoldOutputLatch } from './holdOutputs.ts';
import { FeedGaps } from './feedGaps.ts';
import type { DeviceIo } from '../device.ts';
import type { SideEffect, TinyGModelOptions } from './common.ts';
import { Motion, type Block, type Vec } from './motion.ts';
import { ProbeCycle } from './probing.ts';
import { RxRing } from './rxRing.ts';
import { Settings } from './settings.ts';
import { T, SR_DEFAULTS, RX_BUFFER_SIZE, PLANNER_POOL, HOLD, FW_BUILD, EN_DEFAULTS, type MachineState, type CycleState, type MotionState, type PoolLine, type GcodeModel, ALL_AXES_UNHOMED, EN_FRESH_GCODE } from './edgeDefinitions.ts';

interface DeviceCounters {
  readonly baudRate: number;
  readonly sideEffects: SideEffect[];
  srListWrites: number;
  eepromWrites: number;
  eepromLostBytes: number;
}

interface EdgeHooks {
  wake(board: EdgeState): void;
  newMotion(board: EdgeState): Motion;
  newProbe(board: EdgeState): ProbeCycle;
  isAlarmed(board: EdgeState): number;
  queueCommand(board: EdgeState, label: string, run: () => void): void;
}

/** One board's RAM and peripherals. Only the device facade owns this mutable state. */
export class EdgeState {
  readonly device: DeviceCounters;
  readonly settings: Settings;
  readonly hooks: EdgeHooks;
  eepromBusyUntil = Number.NEGATIVE_INFINITY;
  eepromTx: number[] = [];
  /** A G10 changed an offset that is not saved yet (edgeOffsetSave.ts), and since when the board rests with it. */
  offsetsOwed = false;
  restSince = 0;
  /** When the last byte went either way: one that goes out leaves later than it is printed. */
  lastByteAt = 0;
  /** The timer of the 100 ms in which the board listens before it saves an offset. */
  listening: number | undefined;
  /** Bytes came in while offsets were saved: the reader finds the loss when the save is over. */
  lostInSave = false;
  readonly options: TinyGModelOptions;
  readonly overrides = new LiveOverrides();
  readonly overrideWire = new OverrideWire(this.overrides, {
    build: () => this.options.build?.fb ?? FW_BUILD,
    spindleOn: () => this.spindle !== 'off',
    capped: () => spindleCapped(this.overrides, this.gm.spindleSpeed, {
      low: this.settings.num(this.spindle === 'ccw' ? 'p1wsl' : 'p1csl'),
      high: this.settings.num(this.spindle === 'ccw' ? 'p1wsh' : 'p1csh'),
    }),
    alarm: () => this.hooks.isAlarmed(this),
    queue: (label, fn) => this.hooks.queueCommand(this, label, fn),
  });
  io: DeviceIo | undefined;

  // ---- power and boot
  booted = false;
  bootTimer: number | undefined;
  bannerDelayMs = 0;
  tickTimer: number | undefined;

  // ---- RX ISR and reader state (xio)
  ring = new RxRing(RX_BUFFER_SIZE);
  rxInLine = false;
  xoffSent = false;
  hostXoff = false;
  txHeld: number[] = [];
  rxLost = false;
  lostOpen = false;
  lostFirst = -1;
  lostLast = -1;
  lineDamaged = false;
  gapReport = false;
  partial = '';
  partialOverflow = false;
  flushMarked = false;
  flushMark = -1;
  pool: PoolLine[] = [];
  firstAfterFlush = false;
  filling = false;
  charHeld: { text: string } | null = null;
  linelen = 0;

  // ---- controller flags
  enquiryRequested = false;
  jobKillRequested = false;
  limitAsserted = 0;
  commMode: 'json' | 'text' = 'json';
  motionSync: { tid: number | undefined } | null = null;
  motionSyncRequested: { tid: number | undefined } | null = null;

  // ---- canonical machine
  machine: MachineState = 'ready';
  cycle: CycleState = 'off';
  motionState: MotionState = 'stop';
  /**
   * The runtime's work offset (`mr.gm.work_offset`): the one the running block was queued with, since the
   * runtime takes a block's offsets with its line (@cite EN plan_exec.c:216; the move captured them when it was
   * queued, canonical_machine.c:1311, :1529). Null until the first move of a cycle starts.
   */
  runtimeOffset: Vec | null = null;
  readonly queuedOffset = new WeakMap<Block, Vec>();
  hold: number = HOLD.OFF;
  programPaused = false;
  queueFlushRequested = false;
  queueFlushInput = false;
  queueFlushInputDue = false;
  endHoldRequested = false;
  /** A hold entered during a dwell: the dwell ending does not end the cycle or the hold. */
  dwellHeld = false;
  homed = ALL_AXES_UNHOMED();
  /** 450.07 home records completion of a switch cycle independently of the hom axis flags. */
  completedHome = false;
  gm: GcodeModel = EN_FRESH_GCODE();
  /** `tool_select`: the last T word; M6 moves it to the reported `tool` when it runs. */
  toolSelect = 0;
  spindle: 'off' | 'cw' | 'ccw' = 'off';
  readonly holdOutputs = new HoldOutputLatch();
  /** Direction last driven (`spindle_out.ccw`): kept while the spindle is off. */
  spindleCcw = false;
  mist = false;
  flood = false;
  motorsEnergized = false;
  motorOffTimer: number | undefined;
  startupPending = false;
  startupStarted = 0;
  motion: Motion;
  reportsSuppressed = false;
  lastSr: Record<string, string> = {};
  /** A timed status report request is pending since this time (first request wins), or null. */
  srRequestAt: number | null = null;
  /** The status report list (`sr_set`), EEPROM-backed: kept across reset and boot. */
  srList: string[] = [...SR_DEFAULTS];
  /** rt heartbeat interval, whole seconds 1..60 (RAM only, 0 = off; @cite EN runtime.h:15, :28). */
  hbS = 0;
  hbTimer: number | undefined;
  /** When the board last went quiet for the heartbeat, or last beat (`rt.hb_quiet_since`, @cite EN runtime.h:29). */
  hbQuietSince = 0;
  bootAt = 0;
  /** A G28.2 homing cycle is queued or running (stat 9). */
  homingCycle = false;
  lastQr = PLANNER_POOL;
  /** The G38.2 cycle and the simulated plate (probing.ts). */
  readonly probe: ProbeCycle;

  refusals: { match: RegExp; status: number; count: number }[] = [];
  progress = 0;
  lastRefusal = 0;
  currentTid: number | undefined;
  /** The line being parsed started with `ram:1` (RAM-only writes). */
  ramLine = false;
  fi = 0;
  fiEpoch = 0;
  fiQ = 0;
  fiCycleMs = 0;
  fiRunning = false;
  fiNext = 0;
  fiSince = 0;
  /** The job flag (option `jobFlag`): RAM only; @cite EN3 runtime.c:189-248. */
  feedGaps = new FeedGaps();

  constructor(options: TinyGModelOptions, device: DeviceCounters, hooks: EdgeHooks) {
    this.options = options;
    this.device = device;
    this.hooks = hooks;
    this.settings = new Settings(T, EN_DEFAULTS, options.eeprom ?? {});
    this.motion = hooks.newMotion(this);
    this.probe = hooks.newProbe(this);
  }

  wake(): void { this.hooks.wake(this); }
}
