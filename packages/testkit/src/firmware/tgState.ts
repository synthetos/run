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
  // 2026-12-30 v8, 440.20/query.jsonl, strict group reads before any moves.
  ja: 100000, ct: 0.01, sl: 0, st: 0, mt: 2.0, ej: 1, jv: 2,
  js: 1, tv: 1, qv: 0, sv: 1, si: 500, ec: 0, ee: 0,
  ex: 1, baud: 5, net: 0, gpl: 0, gun: 1, gco: 1, gpa: 2,
  gdi: 0,
  xam: 1, xvm: 800, xfr: 800, xtn: 0.0, xtm: 150.0, xjm: 20, xjh: 40,
  xjd: 0.05, xsn: 1, xsx: 0, xsv: 500, xlv: 100, xlb: 5.0, xzb: 1.0,
  yam: 1, yvm: 800, yfr: 800, ytn: 0.0, ytm: 150.0, yjm: 20, yjh: 40,
  yjd: 0.05, ysn: 1, ysx: 0, ysv: 500, ylv: 100, ylb: 5.0, yzb: 1.0,
  zam: 1, zvm: 800, zfr: 800, ztn: 0.0, ztm: 75.0, zjm: 20, zjh: 40,
  zjd: 0.05, zsn: 0, zsx: 1, zsv: 400, zlv: 100, zlb: 5.0, zzb: 1.0,
  aam: 3, avm: 230400, afr: 230400, atn: -1.0, atm: -1.0, ajm: 5760, ajh: 11520,
  ajd: 0.05, ara: 0.199, asn: 1, asx: 0, asv: 600, alv: 100, alb: 5.0,
  azb: 2.0,
  bam: 0, bvm: 3600, bfr: 3600, btn: -1.0, btm: -1.0, bjm: 20, bjd: 0,
  bra: 1.0,
  cam: 0, cvm: 3600, cfr: 3600, ctn: -1.0, ctm: -1.0, cjm: 20, cjd: 0,
  cra: 1.0,
  p1frq: 100, p1csl: 1000, p1csh: 2000, p1cpl: 0.125, p1cph: 0.2, p1wsl: 1000, p1wsh: 2000,
  p1wpl: 0.125, p1wph: 0.2, p1pof: 0.1,
  g55x: 75.0, g55y: 75.0,
};
