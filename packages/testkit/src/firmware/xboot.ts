/**
 * DEV ONLY. A model of TinyG's xboot bootloader, from its source (XB
 * synthetos/tg-xboot @ 29d08013: src/xboot.c, src/uart.c, src/protocol.h,
 * conf/x192a3.mk). It owns the board's flash and EEPROM while the board is
 * in the bootloader; the flashable board (flashableBoard.ts) owns it the rest
 * of the time.
 *
 * Modelled from the source:
 * - XB-ENTRY: the entry window polls the UART and enters only on ESC; any
 *   other byte is read and ignored. 4.8 s after a power-on or a reset
 *   (12 blinks × 2 × 200 ms), 60 s after a software reset ({"boot":1}, the
 *   reset flag RST_SRF; 150 blinks) (src/xboot.c:236-286, conf/x192a3.mk).
 * - XB-EXIT: when the window ends without ESC, or on `E`, xboot runs
 *   install_firmware() and jumps to address 0 (src/xboot.c:540-545, :700-790).
 * - XB-RX: received bytes go to a two-byte buffer; a third byte before the
 *   main loop reads overwrites the second (src/uart.c:39-61). The model's
 *   main loop reads at once unless the board is busy (programming a page,
 *   sending a reply, computing a CRC).
 * - XB-WDT: the watchdog (WDT_PER_1KCLK, about 1 s) runs from the end of the
 *   window and is reset after each byte the main loop reads and at the start
 *   of a block load (src/xboot.c:329-345, :1140-1143); when it fires the chip
 *   resets (no software-reset flag: the 4.8 s window).
 * - Commands (src/xboot.c:346-772): `a` Y; `A`/`H` set the address (`\r`); `e`
 *   erases the application section AND all EEPROM (`\r`); `b` Y + 0x0200;
 *   `B` size mem data: reads min(size, 512) bytes, then EEPROM block write,
 *   or flash: erase-write of the page at address×2, address += size/2, `\r`;
 *   another memory `?`; `g` size mem: EEPROM (address += size) or flash
 *   (address += size/2) bytes, nothing at all for another memory; `R`, `c`,
 *   `C`, `m` (refused `?` at or above the boot section), `D`, `d`, `l`, `r`,
 *   `F`, `N`, `Q`, `P`, `L`, `E`, `p` `S`, `t` 123 0, `x`/`y`/`T` + 1 byte, `S`
 *   `XBoot++`, `V` `17`, `s` 44 97 1E, `h` + section: CRC-16 or `?`; ESC no
 *   reply; anything else `?`.
 * - XB-NOPROTECT: code, EEPROM and bootloader protection are off
 *   (conf/x192a3.mk), so flash and EEPROM read back as stored.
 *
 * Model limits: SPM timing is a configurable busy time, not measured; a flash
 * block load at an address in the boot section changes nothing (the NVM
 * controller's application-page command cannot write the boot section) and
 * still answers `\r`; reading more than a page overruns xboot's buffer, which
 * the model treats as a watchdog reset.
 *
 * Fault injection (tests): drop a received byte, drop a sent byte, swallow a
 * command (a timeout), report another signature, corrupt or refuse a page
 * write. `eraseCount` and `lockWrites` record anything run must never send.
 */
import '../marker.ts';
import { simCrc16 } from './simFirmware.ts';

import { ACK, ERR, XB_APP_BYTES, XB_BOOT_BYTES, XB_EEPROM_BYTES, XB_PAGE, XbootMemory } from './xbootMemory.ts';
export { XB_APP_BYTES, XB_BOOT_BYTES, XB_EEPROM_BYTES, XB_PAGE };
export const XB_SIGNATURE = Object.freeze([0x44, 0x97, 0x1e]);

const ESC = 0x1b;

export { XBOOT_TIMINGS } from './xbootTypes.ts';
export type { XbootTimings, XbootFaults, XbootHost, XbootOptions } from './xbootTypes.ts';
import { XBOOT_TIMINGS, type XbootTimings, type XbootFaults, type XbootHost, type XbootOptions } from './xbootTypes.ts';
import { XbootHardening } from './xbootHardening.ts';
import { dispatchXboot } from './xbootCommands.ts';

type Pending = { readonly op: number; readonly need: number; readonly bytes: number[] };

export class XbootModel {
  readonly flash: Uint8Array;
  readonly eeprom: Uint8Array;
  faults: XbootFaults;
  readonly timings: XbootTimings;
  /** Times `e` was received (run must never send it). */
  eraseCount = 0;
  /** Lock-bit writes received (run must never send one). */
  lockWrites = 0;
  /** Every command byte the main loop parsed, in order (tests). */
  readonly commands: number[] = [];
  /** Pages programmed (byte addresses), in order. */
  readonly pageWrites: number[] = [];
  #host: XbootHost | null = null;
  #mode: 'off' | 'window' | 'command' = 'off';
  readonly #memory: XbootMemory;
  #pending: Pending | null = null;
  #rx: number[] = [];
  #busyUntil = 0;
  #windowTimer: number | null = null;
  #wdtTimer: number | null = null;
  #busyTimer: number | null = null;
  #rxCount = 0;
  #txCount = 0;
  #byteWord = 0;
  readonly #hardening: XbootHardening;
  #badReset = false;

  constructor(flash: Uint8Array, eeprom: Uint8Array, timings: XbootOptions = {}, faults: XbootFaults = {}) {
    this.#hardening = new XbootHardening(timings.hardened === true);
    this.flash = flash;
    this.eeprom = eeprom;
    this.timings = Object.freeze({ ...XBOOT_TIMINGS, ...timings });
    this.faults = faults;
    this.#memory = new XbootMemory(this, {
      send: bytes => this.#send(bytes),
      busy: ms => this.#busy(ms),
      event: note => (this.#host as XbootHost).event(note),
      reset: () => this.start(this.#host as XbootHost, false),
    });
  }

  get mode(): 'off' | 'window' | 'command' {
    return this.#mode;
  }

  get address(): number {
    return this.#memory.address;
  }

  /** The chip resets into the bootloader. `softwareReset`: the application asked ({"boot":1}). */
  start(host: XbootHost, softwareReset: boolean): void {
    this.stop();
    this.#host = host;
    this.#mode = 'window';
    this.#hardening.reset();
    this.#badReset = false;
    this.#pending = null;
    this.#rx = [];
    this.#memory.address = 0;
    this.#busyUntil = 0;
    const ms = softwareReset ? this.timings.windowSwResetMs : this.timings.windowMs;
    host.event(`xboot: entry window ${ms} ms (${softwareReset ? 'software reset' : 'reset'})`);
    this.#windowTimer = host.setTimeout(() => {
      this.#windowTimer = null;
      if (this.#mode !== 'window') return;
      host.event('xboot: no ESC in the window: jump to the application');
      this.#exit();
    }, ms);
  }

  /** Power off or the board left the bootloader: every timer stops. */
  stop(): void {
    const h = this.#host;
    if (h !== null) {
      if (this.#windowTimer !== null) h.clearTimeout(this.#windowTimer);
      if (this.#wdtTimer !== null) h.clearTimeout(this.#wdtTimer);
      if (this.#busyTimer !== null) h.clearTimeout(this.#busyTimer);
    }
    this.#windowTimer = null;
    this.#wdtTimer = null;
    this.#busyTimer = null;
    this.#mode = 'off';
  }

  /** One byte reaches the UART. */
  receive(byte: number): void {
    const h = this.#host;
    if (h === null || this.#mode === 'off') return;
    if (this.#mode === 'window') {
      // XB-ENTRY: only ESC enters; anything else is read and ignored (src/xboot.c:280-286).
      if (byte !== ESC) return;
      if (this.#windowTimer !== null) h.clearTimeout(this.#windowTimer);
      this.#windowTimer = null;
      this.#mode = 'command';
      h.event('xboot: ESC received: in the bootloader');
      this.#kickWatchdog();
      return;
    }
    if (this.#badReset) return;
    this.#rxCount++;
    if (this.faults.dropRx?.includes(this.#rxCount) === true) {
      this.faults.dropRx = this.faults.dropRx.filter((n) => n !== this.#rxCount);
      h.event(`xboot fault: received byte ${this.#rxCount} dropped`);
      return;
    }
    // XB-RX: a two-byte buffer; a third byte overwrites the second.
    if (this.#rx.length < 2) this.#rx.push(byte);
    else this.#rx[1] = byte;
    this.#pump();
  }

  #now(): number {
    return (this.#host as XbootHost).now();
  }

  #kickWatchdog(): void {
    const h = this.#host as XbootHost;
    if (this.#wdtTimer !== null) h.clearTimeout(this.#wdtTimer);
    this.#wdtTimer = h.setTimeout(() => {
      this.#wdtTimer = null;
      if (this.#mode !== 'command') return;
      // XB-WDT: the chip resets; the reset flag is not the software one, so the short window follows.
      h.event('xboot: watchdog reset');
      this.start(h, false);
    }, this.timings.watchdogMs);
  }

  #busy(ms: number): void {
    this.#busyUntil = Math.max(this.#busyUntil, this.#now()) + ms;
  }

  #pump(): void {
    const h = this.#host as XbootHost;
    if (this.#mode !== 'command') return;
    const wait = this.#busyUntil - this.#now();
    if (wait > 0) {
      if (this.#busyTimer === null) {
        this.#busyTimer = h.setTimeout(() => {
          this.#busyTimer = null;
          this.#pump();
        }, wait);
      }
      return;
    }
    while (this.#rx.length > 0 && this.#mode === 'command' && this.#busyUntil <= this.#now()) {
      const byte = this.#rx.shift() as number;
      this.#kickWatchdog();
      this.#consume(byte);
    }
    if (this.#rx.length > 0 && this.#mode === 'command') this.#pump();
  }

  #send(bytes: readonly number[]): void {
    const h = this.#host as XbootHost;
    const out: number[] = [];
    for (const b of bytes) {
      this.#txCount++;
      if (this.faults.dropTx?.includes(this.#txCount) === true) {
        this.faults.dropTx = this.faults.dropTx.filter((n) => n !== this.#txCount);
        h.event(`xboot fault: sent byte ${this.#txCount} dropped`);
        continue;
      }
      out.push(b & 0xff);
    }
    // A reply goes out when the work before it (page programming, the CRC) is done, and the main loop sits in
    // send_char() while the bytes go out (interrupt-driven, one in flight).
    const start = Math.max(this.#now(), this.#busyUntil);
    this.#busyUntil = start + bytes.length * h.byteMs();
    if (out.length === 0) return;
    const payload = Uint8Array.from(out);
    const delay = start - this.#now();
    if (delay <= 0) h.transmit(payload);
    else h.setTimeout(() => h.transmit(payload), delay);
  }

  #consume(byte: number): void {
    const p = this.#pending;
    if (p !== null) {
      p.bytes.push(byte);
      if (p.bytes.length < p.need) return;
      this.#pending = null;
      this.#finish(p);
      return;
    }
    this.commands.push(byte);
    const swallow = this.faults.swallow;
    if (swallow !== undefined && swallow.count > 0 && swallow.opcode === byte) {
      swallow.count--;
      (this.#host as XbootHost).event(`xboot fault: command 0x${byte.toString(16)} swallowed`);
      // Its parameters are swallowed too.
      const need = { 0x48: 3, 0x41: 2, 0x42: 3, 0x67: 3, 0x68: 1, 0x54: 1 }[byte] ?? 0;
      if (need > 0) this.#pending = { op: -1, need, bytes: [] };
      return;
    }
    if (!this.#hardening.command(byte)) {
      this.#send([ERR]);
      if (this.#hardening.mustReset) {
        // Firmware spins without feeding the watchdog after the second bad command.
        this.#badReset = true;
        this.#rx = [];
        (this.#host as XbootHost).event('xboot: bad command limit: waiting for watchdog reset');
      }
      return;
    }
    dispatchXboot(byte, {
      send: (bytes) => this.#send(bytes),
      pending: (op, need) => { this.#pending = { op, need, bytes: [] }; },
      erase: () => {
        this.eraseCount++;
        this.flash.fill(0xff, 0, XB_APP_BYTES);
        this.eeprom.fill(0xff);
        (this.#host as XbootHost).event('xboot: CHIP ERASE (application and EEPROM)');
        this.#busy(50);
        this.#send([ACK]);

      },
      readWord: () => {
        const at = (this.#memory.address << 1) % (XB_APP_BYTES + XB_BOOT_BYTES);
        this.#memory.address++;
        return [this.flash[at + 1] ?? 0xff, this.flash[at] ?? 0xff];
      },
      writeBuffer: () => {
        if (this.#memory.address >= XB_APP_BYTES >> 1) { this.#send([ERR]); return; }
        this.#memory.program((this.#memory.address << 1) & ~(XB_PAGE - 1), this.#memory.pageBuffer);
        this.#send([ACK]);
      },
      readEeprom: () => this.eeprom[this.#memory.address++ % XB_EEPROM_BYTES] as number,
      signature: this.faults.signature ?? XB_SIGNATURE,
      leave: () => this.#leaveAfterSend(),
    });
  }

  #finish(p: Pending): void {
    const [b0 = 0, b1 = 0, b2 = 0] = p.bytes;
    switch (p.op) {
      case -1: // a swallowed command's parameters (fault injection)
        return;
      case 0x41:
        this.#memory.address = (b0 << 8) | b1;
        this.#send([ACK]);
        return;
      case 0x48:
        this.#memory.address = (b0 << 16) | (b1 << 8) | b2;
        this.#send([ACK]);
        return;
      case 0x42: {
        const size = (b0 << 8) | b1;
        if (p.bytes.length === 3) {
          // XB-RX in a block load: the loop reads min(size, 512) data bytes, fast enough to keep up.
          this.#kickWatchdog();
          const n = Math.min(size, XB_PAGE);
          if (n > 0) {
            this.#pending = { op: 0x142, need: 3 + n, bytes: [b0, b1, b2] };
            return;
          }
          this.#memory.blockLoad(size, b2, []);
          return;
        }
        return;
      }
      case 0x142: {
        const [h0 = 0, h1 = 0, mem = 0, ...data] = p.bytes;
        this.#memory.blockLoad((h0 << 8) | h1, mem, data);
        return;
      }
      case 0x67:
        this.#memory.blockRead((b0 << 8) | b1, b2);
        return;
      default:
        this.#finishSingle(p.op, b0);
    }
  }

  #finishSingle(op: number, b0: number): void {
    switch (op) {
      case 0x63:
        this.#byteWord = b0;
        this.#send([ACK]);
        return;
      case 0x43: {
        const word = this.#byteWord | (b0 << 8);
        const at = (this.#memory.address << 1) % XB_PAGE;
        this.#memory.pageBuffer[at] = word & 0xff;
        this.#memory.pageBuffer[at + 1] = word >> 8;
        this.#memory.address++;
        this.#send([ACK]);
        return;
      }
      case 0x44:
        this.eeprom[this.#memory.address % XB_EEPROM_BYTES] = b0;
        this.#memory.address++;
        this.#send([ACK]);
        return;
      case 0x6c:
        this.lockWrites++;
        (this.#host as XbootHost).event('xboot: LOCK BITS written');
        this.#send([ACK]);
        return;
      case 0x78:
      case 0x79:
        this.#send([ACK]);
        return;
      case 0x54:
        this.#hardening.select(b0);
        this.#send([ACK]);
        return;
      case 0x68: {
        const section = { 0x46: [0, XB_APP_BYTES + XB_BOOT_BYTES], 0x41: [0, XB_APP_BYTES], 0x42: [XB_APP_BYTES, XB_APP_BYTES + XB_BOOT_BYTES], 0x61: [0, XB_APP_BYTES / 2], 0x74: [XB_APP_BYTES / 2, XB_APP_BYTES] }[b0];
        if (section === undefined) {
          this.#send([ERR]);
          return;
        }
        this.#busy(this.timings.crcMs);
        const crc = simCrc16(this.flash, section[0], section[1]);
        this.#send([crc >> 8, crc & 0xff]);
        return;
      }
    }
  }

  #leaveAfterSend(): void {
    const h = this.#host as XbootHost;
    const wait = Math.max(0, this.#busyUntil - this.#now());
    this.#mode = 'off';
    if (this.#wdtTimer !== null) h.clearTimeout(this.#wdtTimer);
    this.#wdtTimer = null;
    h.setTimeout(() => this.#exit(), wait + 1);
  }

  #exit(): void {
    const h = this.#host as XbootHost;
    this.stop();
    h.jumpToApplication();
  }
}
