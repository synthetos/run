/** Simulated device and test controls for the edge-next model. */
import '../marker.ts';
import { priorOverrideProgram } from './liveOverrides.ts';
import type { DeviceIo, SimDevice } from '../device.ts';
import type { ModelSnapshot, SideEffect, TinyGModelOptions } from './common.ts';
import { enComputeArc } from './arcs.ts';
import { AXES, type Vec, type ArcPath } from './motion.ts';
import { Settings } from './settings.ts';
import { wake } from './edgeController.ts';
import { powerUp } from './edgeBoot.ts';
import { machineStatus, isAlarmed } from './edgeMachine.ts';
import { newProbe, newMotion } from './edgePlanner.ts';
import { queueCommand } from './edgeMoves.ts';
import { endListening } from './edgeOffsetSave.ts';
import { eepromBusy, recordEvent, boardTime } from './edgeOutput.ts';
import { EdgeState } from './edgeState.ts';
import { trapRealtime, bufferByte } from './edgeReceive.ts';

/**
 * `TinyGEdgeNextModel`: a behavioural model of TinyG edge-next (ROADMAP
 * P0-11, RUN_PLAN §8.1), the primary target.
 *
 * Every behaviour a safety claim depends on is tagged `@behaviour <id>` here
 * and listed, with its `@cite` (file:line at edge-next a7489b79,
 * `vendor/firmware-pins.json`) and `@status`, in `behaviours.ts`, from which
 * STATUS.md is generated. Citations are `firmware/tinyg/<file>:<line>`.
 *
 * Structure follows the firmware so a reviewer can read the two side by side:
 * - `receive()` is the USB RX ISR (xio/xio_usb.c:195-278);
 * - `pass()` is one pass of `_controller_HSM()` (controller.c:157-205);
 * - `readline()` is `_readline_linemode()` / `_readline_charmode()` (xio.c);
 * - `gets()` is `_gets_helper()` (xio/xio_usart.c:263-372);
 * - `alarm()`, `requestFeedhold()`, `clear()` ... mirror canonical_machine.c.
 *
 * DEV ONLY. Nothing in a production bundle may import this (T-S40).
 */

export { EN_GCODE_SYNTAX, classifyLine, scanTid, arcSweeps } from './edgeDefinitions.ts';

export class TinyGEdgeNextModel implements SimDevice {
  readonly usb = Object.freeze({ vendorId: 0x0403, productId: 0x6015 });
  readonly baudRate = 115200;
  readonly settings: Settings;
  readonly sideEffects: SideEffect[] = [];
  /** Bytes the board lost because they arrived while a persisted write was stalling it (EEPROM). */
  eepromLostBytes = 0;
  /** Persisted settings writes that changed EEPROM (each stalled the board). */
  eepromWrites = 0;
  /** Writes of the status report list (`{"sr":{...}}`) that changed it. */
  srListWrites = 0;
  readonly #state: EdgeState;

  constructor(options: TinyGModelOptions = {}) {
    this.#state = new EdgeState(options, this, { wake, newMotion, newProbe, isAlarmed, queueCommand });
    this.settings = this.#state.settings;
  }

  // =====================================================================
  // SimDevice
  // =====================================================================

  attach(io: DeviceIo): void {
    if (this.#state.io !== undefined) throw new Error('model already attached');
    this.#state.io = io;
    if ((this.#state.options.start ?? 'ready') === 'boot') {
      powerUp(this.#state, true);
    } else {
      powerUp(this.#state, false);
      priorOverrideProgram(this.#state.overrides, this.#state.options.overrideProgram);
    }
  }

  /**
   * The USB RX ISR (@cite EN xio/xio_usb.c:195-278). Realtime characters are
   * trapped before the ring-full test, so they act even when the ring is full.
   */
  receive(byte: number, overrun: boolean): void {
    if (!this.#state.booted) return; // the UART is not initialised yet (model limit: bytes during boot are lost)
    // Any byte in, realtime characters too, restarts the heartbeat interval (@cite EN xio/xio_usb.c:199; runtime.c:57-60).
    this.#state.hbQuietSince = boardTime(this.#state);
    this.#state.lastByteAt = boardTime(this.#state);
    if (eepromBusy(this.#state)) {
      // @behaviour EN-EEPROM-STALL (model): a persisted write stalls the board; bytes sent meanwhile are lost.
      this.eepromLostBytes++;
      this.#state.lostInSave = this.#state.options.offsetSaveMs !== undefined;
      recordEvent(this.#state, `byte 0x${byte.toString(16).padStart(2, '0')} lost: EEPROM write in progress`);
      return;
    }
    endListening(this.#state);
    if (trapRealtime(this.#state, byte)) return;
    bufferByte(this.#state, byte, overrun);
  }

  injectLimitSwitch(input: number): void {
    // controller_assert_limit_condition() (@cite EN controller.c:488-491)
    this.#state.limitAsserted = input;
    wake(this.#state);
  }

  /**
   * Test control (fault injection, not firmware behaviour): the next `count` G-code lines matching `match` are
   * answered with `status` and not run. Models the refusal the firmware bug hunt found (2026-11-02): back-to-back
   * G10 L2/L20 answered with status 13 (buffer full) although the host waited for each reply (cause unknown).
   */
  injectRefusal(match: RegExp, status: number, count = 1): void {
    this.#state.refusals.push({ match, status, count });
  }

  setReportSuppression(on: boolean): void {
    this.#state.reportsSuppressed = on;
    if (!on) wake(this.#state);
  }

  resetBoard(): void {
    recordEvent(this.#state, 'board reset');
    powerUp(this.#state, true);
  }

  /** Test control: the touch plate's top at machine Z `z` (mm), or no plate. Contact while machine Z ≤ `z`. */
  setProbePlate(z: number | null): void {
    this.#state.probe.setPlate(z);
    wake(this.#state);
  }

  /** Test control: the owner holds the plate to the tool (contact whatever Z), or lets go. */
  setProbeTouch(touching: boolean): void {
    this.#state.probe.setTouch(touching);
    wake(this.#state);
  }

  /** Test control: the probe lead is connected (default) or off. */
  setProbeLead(connected: boolean): void {
    this.#state.probe.setLead(connected);
    wake(this.#state);
  }

  setBannerDelay(extraMs: number): void {
    this.#state.bannerDelayMs = extraMs;
  }

  // =====================================================================
  // Test-facing inspection and controls
  // =====================================================================

  snapshot(): ModelSnapshot {
    const now = boardTime(this.#state);
    this.#state.motion.advance(now);
    return {
      stat: machineStatus(this.#state),
      hold: this.#state.hold,
      machineState: this.#state.machine,
      cycleState: this.#state.cycle,
      motionState: this.#state.motionState,
      spindle: this.#state.spindle,
      coolant: { mist: this.#state.mist, flood: this.#state.flood },
      motorsEnergized: this.#state.motorsEnergized,
      plannerAvailable: this.#state.motion.available(),
      rxCount: this.#state.ring.count,
      homed: [...this.#state.homed],
      position: this.#state.motion.position(now),
      motors: this.#state.motion.motorPosition(now),
      velocity: this.#state.motion.velocity(now),
      booted: this.#state.booted,
      srList: [...this.#state.srList],
    };
  }

  /**
   * Test hook: the machine now stands at `p` (machine coordinates, mm), as
   * if another program had moved it while idle (HIL-1.6 in the test kit).
   * Only an idle model can be moved: a queued or running move would make
   * the jump meaningless.
   */
  setMachinePosition(p: Partial<Record<'x' | 'y' | 'z' | 'a' | 'b' | 'c', number>>): void {
    const now = boardTime(this.#state);
    if (!this.#state.motion.runtimeIdle()) throw new Error('setMachinePosition: the model is moving');
    const next = this.#state.motion.position(now);
    for (const [axis, v] of Object.entries(p)) next[AXES.indexOf(axis as (typeof AXES)[number])] = v;
    this.#state.motion.setPosition(next);
    this.#state.gm.position = [...next];
  }

  /** Test hook: mark axes homed at their current position, as a completed G28.2 would. */
  setHomed(axes: readonly ('x' | 'y' | 'z' | 'a' | 'b' | 'c')[]): void {
    this.#state.completedHome = axes.length > 0;
    for (const a of axes) this.#state.homed[AXES.indexOf(a)] = true;
  }

  get jobFlag(): 0 | 1 { return this.#state.feedGaps.job; }
}

/**
 * The edge-next G17 center-format arc from the start, end and I/J offsets (mm), with no P word and both
 * plane end points given: `enComputeArc()` (arcs.ts). Throws when the firmware would alarm instead.
 */
export function arcPath(from: Vec, to: Vec, i: number, j: number, clockwise: boolean): ArcPath {
  const result = enComputeArc({ from, to, i, j, clockwise, fullCircle: false, rotations: 0 });
  if (!result.ok) throw new Error(`edge-next would alarm: ${result.status}`);
  return result.path;
}
