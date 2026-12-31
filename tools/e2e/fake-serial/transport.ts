/**
 * The fake-serial replacement for the transport seam (ROADMAP P0-14).
 * TEST BUILD ONLY: `vite build --mode fake-serial` resolves every import of
 * apps/web/src/machine-worker/transport.ts to this file
 * (apps/web/build/fakeSerial.ts). A production build never contains it: it
 * imports the test kit, whose marker the bundle scan refuses.
 *
 * Each `request()` creates a fresh simulated TinyG edge-next board (the
 * test kit's `TinyGEdgeNextModel`, booting so it prints its banners) behind
 * a `SimEndpoint` and a `MockSerialPort`, on a real-time clock, and hands
 * the worker a `MockTransport` over that port. Every port is also listed on
 * `globalThis.__RUN_FAKE_SERIAL__` inside the worker, so a Playwright test
 * can inspect what the worker did to it (`openLog`, for example) with
 * `worker.evaluate`.
 *
 * `createTransportSource` keeps the seam's exact signature (see there); the
 * other exports serve this file's own tests.
 *
 * The selector is honoured as a real source must: the fake has one granted
 * port, the simulated edge-next board (FTDI 0403:6015) at grant index 0, and
 * any other selector resolves null (refuse, never guess).
 */
import { FlashableBoard, MockSerialPort, SimEndpoint, TinyGEdgeNextModel, type Clock, type FlashableBoardOptions, type TinyGModelOptions } from '@synthetos/testkit';
import type { PortSelector, TransportSource } from '@synthetos/machine';
import { MockTransport } from './mockTransport.ts';

/** Default to the minimum full-control v8 build. Legacy cases supply their own build. */
const DEFAULT_BUILD = Object.freeze({ fb: 450.07, fv: 0.97, hv: 8, layout: 10003 });

/** The simulated board that may lift Z after Stop job. The product's own list is LIFT_BUILDS in packages/machine. */
const FAKE_LIFT_BUILDS = Object.freeze([Object.freeze({ hv: 8, fb: 450.09, fbs: null, worstMs: 400 })]);

/** Where the ports this source created are listed, in the worker's global scope. */
export const FAKE_SERIAL_GLOBAL = '__RUN_FAKE_SERIAL__';

/**
 * Probe Z (SAFETY §4.5c, T-S132): the plain fake board has a Z-min probe input (`zsn` 4, the firmware's stock
 * default), a probe jerk and a normally open plate, as if configured before; a spec's own EEPROM values win.
 */
const PROBE_SETTINGS: Readonly<Record<string, number>> = Object.freeze({ zsn: 4, zjh: 40, prbp: 0 });

/** Where the plain fake board's simulated touch plate sits: its top 3 mm below the start Z (machine mm). */
export const FAKE_PLATE_Z = -3;

/** The simulated board's boot time before its first banner, ms. */
const BOOT_MS = 50;

/** The flashable board's link rate (fast, so a whole flash takes seconds in real time). */
const FLASH_LINK_BAUD = 2_000_000;

/** A persisted settings write stalls the simulated board this long (EEPROM; bytes sent meanwhile are lost). */
const EEPROM_WRITE_MS = 25;

export interface FakeSerialRegistry {
  readonly ports: MockSerialPort[];
  /**
   * The plain simulated boards, in creation order (the last is the one in use): a spec drives the probe input
   * through them with `worker.evaluate`, e.g. `devices.at(-1).setProbeTouch(true)` or `setProbePlate(z)`.
   */
  readonly devices?: TinyGEdgeNextModel[];
  /**
   * Options for the next simulated board only (then cleared): a spec sets, for example, an EEPROM image with
   * homing switches before it opens the port (amendment 2026-11-02 specs).
   */
  next?: Partial<TinyGModelOptions> | undefined;
  /**
   * The firmware update specs (SAFETY §4.8 as amended 2026-11-03): when set before the first open, the source keeps
   * ONE simulated flashable board (the xboot model plus the edge-next model running the flashed image) behind one
   * MockSerialPort for every request, as the FTDI port stays the same across `{"boot":1}`. Its link runs fast so a
   * whole flash takes seconds.
   */
  flashable?: FlashableBoardOptions | undefined;
  /** The persistent flashable board and its port, once created. */
  board?: { readonly device: FlashableBoard; readonly endpoint: SimEndpoint; readonly port: MockSerialPort } | undefined;
}

/** A `Clock` on the host's real timers (the virtual clock is for unit tests). */
export function realTimeClock(): Clock {
  const start = performance.now();
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let next = 1;
  return {
    now: () => performance.now() - start,
    setTimeout: (callback, delayMs) => {
      const id = next++;
      timers.set(
        id,
        setTimeout(() => {
          timers.delete(id);
          callback();
        }, delayMs),
      );
      return id;
    },
    clearTimeout: (id) => {
      clearTimeout(timers.get(id));
      timers.delete(id);
    },
  };
}

function registry(): FakeSerialRegistry {
  const scope = globalThis as unknown as Record<string, FakeSerialRegistry | undefined>;
  const existing = scope[FAKE_SERIAL_GLOBAL];
  if (existing !== undefined) return existing;
  const created: FakeSerialRegistry = { ports: [], devices: [] };
  scope[FAKE_SERIAL_GLOBAL] = created;
  return created;
}

/** The one port the fake has granted: the simulated board's FTDI identity at index 0. */
export const FAKE_GRANTED_PORT: PortSelector = Object.freeze({ usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 });

export function createTransportSource(): TransportSource {
  return Object.freeze({
    kind: 'fake',
    liftBuilds: FAKE_LIFT_BUILDS,
    request: (selector: PortSelector) => {
      const g = FAKE_GRANTED_PORT;
      if (selector.usbVendorId !== g.usbVendorId || selector.usbProductId !== g.usbProductId || selector.grantIndex !== g.grantIndex) {
        return Promise.resolve(null);
      }
      const reg = registry();
      if (reg.flashable !== undefined) {
        if (reg.board === undefined) {
          const device = new FlashableBoard({ linkBaud: FLASH_LINK_BAUD, ...reg.flashable, model: { bootMs: BOOT_MS, eepromWriteMs: EEPROM_WRITE_MS, rxm: 0, ...reg.flashable.model } });
          const endpoint = new SimEndpoint({ clock: realTimeClock(), device, link: { baudRate: FLASH_LINK_BAUD, latencyMs: 1, coalesceMs: 4 } });
          const port = new MockSerialPort(endpoint);
          reg.board = { device, endpoint, port };
          reg.ports.push(port);
        }
        // The same port, reopened: a disconnected (unplugged) board has no port until it is plugged back in.
        return Promise.resolve(reg.board.endpoint.connected ? new MockTransport(reg.board.port) : null);
      }
      const next = reg.next ?? {};
      reg.next = undefined;
      // In character mode (rxm 0), as a board another sender used: a job then switches it to line mode and back (H77).
      const device = new TinyGEdgeNextModel({ start: 'boot', bootMs: BOOT_MS, eepromWriteMs: EEPROM_WRITE_MS, rxm: 0, build: DEFAULT_BUILD, ...next });
      const endpoint = new SimEndpoint({ clock: realTimeClock(), device });
      enableProbeInput(device);
      const port = new MockSerialPort(endpoint);
      registry().ports.push(port);
      registry().devices?.push(device);
      return Promise.resolve(new MockTransport(port));
    },
  });
}

/** The probe settings the plain board was configured with (persisted, so no EEPROM write is counted), and the plate. */
function enableProbeInput(device: TinyGEdgeNextModel): void {
  for (const [key, value] of Object.entries(PROBE_SETTINGS)) {
    if (device.settings.eeprom[key] !== undefined) continue;
    device.settings.setRam(key, value);
    device.settings.persist(key);
  }
  device.setProbePlate(FAKE_PLATE_Z);
}
