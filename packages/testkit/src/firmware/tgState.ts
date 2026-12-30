/** Per-device RAM and peripherals for the 440.21 model. */
import '../marker.ts';
import type { DeviceIo } from '../device.ts';
import type { SideEffect, TinyGModelOptions } from './common.ts';
import { Motion } from './motion.ts';
import { RxRing } from './rxRing.ts';
import { Settings } from './settings.ts';
import { FW_BUILD, T, RX_BUFFER_SIZE, HOLD, TG_DEFAULTS, type MachineState, type GcodeModel, fresh, unhomed } from './tgDefinitions.ts';

interface Device {
  readonly sideEffects: SideEffect[];
  loopBlocked(): boolean;
}

export class TgState {
  readonly device: Device;
  readonly settings: Settings;
  readonly options: TinyGModelOptions;
  readonly build: number;
  io: DeviceIo | undefined;

  booted = false;
  bootTimer: number | undefined;
  bannerDelayMs = 0;
  tickTimer: number | undefined;

  // xio
  ring = new RxRing(RX_BUFFER_SIZE);
  partial = '';
  partialOverflow = false;
  xoffSent = false;
  hostXoff = false;
  txStalled = false;
  txHeld: number[] = [];

  // controller flags (set by the ISR, serviced by the main loop)
  resetRequested = false;
  feedholdRequested = false;
  queueFlushRequested = false;
  cycleStartRequested = false;
  limitThrown = false;
  commMode: 'json' | 'text' = 'json';
  linelen = 0;

  // canonical machine
  machine: MachineState = 'ready';
  cycle: 'off' | 'machining' = 'off';
  motionState: 'stop' | 'run' | 'hold' = 'stop';
  hold: number = HOLD.OFF;
  combined = 1;
  homed = unhomed();
  gm: GcodeModel = fresh();
  spindle: 'off' | 'cw' | 'ccw' = 'off';
  mist = false;
  flood = false;
  motorsEnergized = false;
  motion: Motion;
  reportsSuppressed = false;
  lastSr: Record<string, string> = {};
  lastSrAt = -Infinity;
  progress = 0;

  constructor(options: TinyGModelOptions, device: Device, createMotion: (board: TgState) => Motion) {
    this.device = device;
    this.options = options;
    this.build = options.stockBuild ?? FW_BUILD;
    this.settings = new Settings(T, this.build === 440.20 ? STOCK_DEFAULTS : TG_DEFAULTS, options.eeprom ?? {});
    this.motion = createMotion(this);
  }
}

// 440.20 firmware/tinyg/settings/settings_default.h:52-82,110-158.
// Motor power uses MOTOR_POWERED_IN_CYCLE (2) from settings.h.
const STOCK_DEFAULTS = {
  ...TG_DEFAULTS,
  '1ma': 0, '1sa': 1.8, '1tr': 1.25, '1mi': 8, '1po': 0, '1pm': 2,
  '2ma': 1, '2sa': 1.8, '2tr': 1.25, '2mi': 8, '2po': 0, '2pm': 2,
  '3ma': 2, '3sa': 1.8, '3tr': 1.25, '3mi': 8, '3po': 0, '3pm': 2,
  '4ma': 3, '4sa': 1.8, '4tr': 360, '4mi': 8, '4po': 0, '4pm': 2,
  xsn: 1, xsx: 0, ysn: 1, ysx: 0, zsn: 0, zsx: 1, asn: 1, asx: 0,
};
