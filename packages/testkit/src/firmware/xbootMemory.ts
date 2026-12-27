/** Block storage and word addressing in the fake xboot. */
import '../marker.ts';
import type { XbootFaults, XbootTimings } from './xbootTypes.ts';

export const XB_PAGE = 512;
export const XB_APP_BYTES = 0x30000;
export const XB_BOOT_BYTES = 0x2000;
export const XB_EEPROM_BYTES = 0x800;
export const ACK = 0x0d;
export const ERR = 0x3f;

interface MemoryDevice {
  readonly flash: Uint8Array;
  readonly eeprom: Uint8Array;
  readonly pageWrites: number[];
  readonly faults: XbootFaults;
  readonly timings: XbootTimings;
}

interface MemoryIo {
  send(bytes: readonly number[]): void;
  busy(ms: number): void;
  event(note: string): void;
  reset(): void;
}

export class XbootMemory {
  readonly #device: MemoryDevice;
  readonly #io: MemoryIo;
  address = 0;
  readonly pageBuffer = new Uint8Array(XB_PAGE).fill(0xff);
  blockLoads = 0;

  constructor(device: MemoryDevice, io: MemoryIo) {
    this.#device = device;
    this.#io = io;
  }

  blockLoad(size: number, mem: number, data: readonly number[]): void {
    const buffer = new Uint8Array(XB_PAGE).fill(0xff);
    buffer.set(data.slice(0, XB_PAGE));
    this.blockLoads++;
    if (this.#device.faults.refuseBlockLoadFrom !== undefined && this.blockLoads >= this.#device.faults.refuseBlockLoadFrom) {
      this.#io.send([ERR]);
      return;
    }
    if (mem === 0x45) {
      // EEPROM block write (src/xboot.c:1155-1161).
      for (let i = 0; i < size; i++) this.#device.eeprom[(this.address + i) % XB_EEPROM_BYTES] = buffer[i] as number;
      this.address += size;
      this.#io.send([ACK]);
      return;
    }
    if (mem === 0x46 || mem === 0x55) {
      const byteAddress = this.address << 1;
      this.address += size >> 1;
      if (mem === 0x46) this.program(byteAddress & ~(XB_PAGE - 1), buffer);
      this.#io.send([ACK]);
      return;
    }
    this.#io.send([ERR]);
  }

  program(page: number, buffer: Uint8Array): void {
    this.#io.busy(this.#device.timings.pageWriteMs);
    // Model limit: the application-page command cannot write the boot section.
    if (page >= XB_APP_BYTES) {
      this.#io.event(`xboot: page write at 0x${page.toString(16)} (boot section) has no effect`);
      return;
    }
    this.#device.flash.set(buffer, page);
    this.#device.pageWrites.push(page);
    const c = this.#device.faults.corruptPage;
    if (c !== undefined && c.count > 0 && c.byteAddress === page) {
      c.count--;
      this.#device.flash[page + 17] = (this.#device.flash[page + 17] as number) ^ 0x40;
      this.#io.event(`xboot fault: page 0x${page.toString(16)} written with a flipped bit`);
    }
  }

  blockRead(size: number, mem: number): void {
    if (size > XB_PAGE) {
      // The read overruns xboot's page buffer: undefined; the model resets the chip.
      this.#io.event('xboot: block read larger than the page buffer: the board resets');
      this.#io.reset();
      return;
    }
    if (mem === 0x45) {
      const out: number[] = [];
      for (let i = 0; i < size; i++) out.push(this.#device.eeprom[(this.address + i) % XB_EEPROM_BYTES] as number);
      this.address += size;
      this.#io.send(out);
      return;
    }
    if (mem === 0x46 || mem === 0x55 || mem === 0x50) {
      const start = this.address << 1;
      const out: number[] = [];
      for (let i = 0; i < size; i++) out.push(mem === 0x46 ? (this.#device.flash[start + i] ?? 0xff) : 0xff);
      this.address = (start + size) >> 1;
      this.#io.send(out);
      return;
    }
    // A bad memory type sends nothing at all (src/xboot.c:1236-1240).
  }
}
