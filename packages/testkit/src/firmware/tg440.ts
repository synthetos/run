/** Device and test controls for the 440.21 model. */
import '../marker.ts';
import type { DeviceIo, SimDevice } from '../device.ts';
import type { ModelSnapshot, SideEffect, TinyGModelOptions } from './common.ts';
import { AXES } from './motion.ts';
import { Settings } from './settings.ts';
import { powerUp, wake } from './tgController.ts';
import { machineStatus, newMotion } from './tgMachine.ts';
import { transmit, recordEvent, boardTime } from './tgOutput.ts';
import { CHAR, TX_CAPACITY, XOFF_HI } from './tgDefinitions.ts';
import { TgState } from './tgState.ts';

/**
 * `TinyG440Model`: a behavioural model of stock TinyG master 440.21 (ROADMAP
 * P0-11, RUN_PLAN §8.1), the fallback dialect.
 *
 * "As OLD-TP §7, corrected": M0 does not pause; arcs are not soft-limited;
 * a host XON deadlocks the transmitter; ^X can be deferred. Every
 * `@behaviour <id>` here is listed with its `@cite` (file:line at master
 * d0418390, build 440.21) and `@status` in `behaviours.ts`.
 *
 * Structure follows the firmware:
 * - `receive()` is the USB RX ISR (xio/xio_usb.c:138-192);
 * - `pass()` is one pass of `_controller_HSM()` (controller.c:151-190);
 * - `commandDispatch()` is `_command_dispatch()` (controller.c:201-289);
 * - the canonical machine follows canonical_machine.c.
 *
 * DEV ONLY. Nothing in a production bundle may import this (T-S40).
 */
export { TG_GCODE_SYNTAX, checksum440 } from './tgDefinitions.ts';

export class TinyG440Model implements SimDevice {
  readonly usb = Object.freeze({ vendorId: 0x0403, productId: 0x6015 });
  readonly baudRate = 115200;
  readonly settings: Settings;
  readonly sideEffects: SideEffect[] = [];
  readonly #state: TgState;

  constructor(options: TinyGModelOptions = {}) {
    this.#state = new TgState(options, this, newMotion);
    this.settings = this.#state.settings;
  }

  // ---------------------------------------------------------------- SimDevice

  attach(io: DeviceIo): void {
    if (this.#state.io !== undefined) throw new Error('model already attached');
    this.#state.io = io;
    powerUp(this.#state, (this.#state.options.start ?? 'ready') === 'boot');
  }

  /** The USB RX ISR (@cite TG xio/xio_usb.c:138-192). @behaviour TG-RT-TRAP: four bytes are trapped anywhere. */
  receive(byte: number, overrun: boolean): void {
    if (!this.#state.booted) return;
    if (byte === CHAR.RESET) {
      // @behaviour TG-RESET-DEFERRED: only a flag; the main loop resets (@cite TG xio/xio_usb.c:146-149)
      this.#state.resetRequested = true;
      wake(this.#state);
      return;
    }
    if (byte === CHAR.FEEDHOLD) {
      this.#state.feedholdRequested = true; // @cite TG canonical_machine.c:1259
      wake(this.#state);
      return;
    }
    if (byte === CHAR.FLUSH) {
      // @behaviour TG-RT-FLUSH-LATCHED: trapped anywhere, even inside a comment like `(50%)` (@cite TG xio/xio_usb.c:154-157)
      this.#state.queueFlushRequested = true;
      wake(this.#state);
      return;
    }
    if (byte === CHAR.CYCLE_START) {
      this.#state.cycleStartRequested = true;
      wake(this.#state);
      return;
    }
    if (this.settings.num('ex') === 1) {
      if (byte === CHAR.XOFF) {
        this.#state.hostXoff = true;
        return;
      }
      if (byte === CHAR.XON) {
        // @behaviour TG-HOST-XON-DEADLOCK: CTRLA_RXON_TXOFF turns the TX interrupt off (E142, @cite TG xio/xio_usb.c:167-171)
        this.#state.txStalled = true;
        recordEvent(this.#state, 'host XON: transmitter stalled (E142)');
        return;
      }
    }
    // @behaviour TG-NO-KILL-ENQ: 0x04 and 0x05 are not trapped; they enter the ring as data.
    // @behaviour TG-RX-RING: a full ring tosses the byte silently (@cite TG xio/xio_usb.c:178-191)
    if (this.#state.ring.push(byte, overrun)) {
      // @behaviour TG-RX-XOFF
      if (this.settings.num('ex') === 1 && !this.#state.xoffSent && this.#state.ring.count > XOFF_HI) {
        this.#state.xoffSent = true;
        transmit(this.#state, [CHAR.XOFF]);
      }
    } else {
      // @behaviour TG-OVERRUN-SPLICE: nothing records the loss, so the reader joins what is left.
      recordEvent(this.#state, 'RX ring full: byte tossed');
    }
    wake(this.#state);
  }

  injectLimitSwitch(input: number): void {
    void input;
    this.#state.limitThrown = true;
    wake(this.#state);
  }

  setReportSuppression(on: boolean): void {
    this.#state.reportsSuppressed = on;
    if (!on) wake(this.#state);
  }

  resetBoard(): void {
    recordEvent(this.#state, 'board reset');
    powerUp(this.#state, true);
  }

  setBannerDelay(extraMs: number): void {
    this.#state.bannerDelayMs = extraMs;
  }

  // ---------------------------------------------------------------- inspection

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
    };
  }

  /** Test hook: mark axes homed (homing is not modelled). */
  setHomed(axes: readonly ('x' | 'y' | 'z' | 'a' | 'b' | 'c')[]): void {
    for (const a of axes) this.#state.homed[AXES.indexOf(a)] = true;
  }

  /** True while a full, stalled transmit buffer blocks the main loop (the E128 class). */
  loopBlocked(): boolean {
    return this.#state.txStalled && this.#state.txHeld.length >= TX_CAPACITY;
  }

}
