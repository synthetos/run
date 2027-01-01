import { expect } from 'vitest';
import type { PortSelector, Transport, TransportInfo, TransportOpenOptions, TransportSource } from '@synthetos/machine';
import type { MachineWorkerHost } from '../src/machine-worker/host.ts';

/** The worker's navigator on a desktop OS: Node's own (`Node.js/<v>`) is not one, and T-S77 refuses an OS it cannot tell. */
export const DESKTOP_NAVIGATOR = Object.freeze({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', maxTouchPoints: 0 });

export const COMMITTED_MANIFEST = null;
export const BENCH_ORIGIN = 'http://localhost:8793';
export const STAGING_ORIGIN = 'https://staging.run.synthetos.com';
export const PRODUCTION_ORIGIN = 'https://run.synthetos.com';
export const VALID_NOW = new Date('2026-11-06T12:00:00Z');

/** Edge-next answers (footer rev 3) for the probe and READING, keyed by token. */
export const EN: Readonly<Record<string, string>> = {
  sr: '{"r":{"sr":{"posx":0,"vel":0,"stat":1}},"f":[3,0,10]}',
  fb: '{"r":{"fb":450.02},"f":[3,0,10]}',
  fv: '{"r":{"fv":0.97},"f":[3,0,10]}',
  hp: '{"r":{"hp":1},"f":[3,0,10]}',
  id: '{"r":{"id":"EN-1"},"f":[3,0,10]}',
  hv: '{"r":{"hv":8},"f":[3,0,10]}',
  fbs: '{"r":{},"f":[3,100,10]}',
  spep: '{"r":{"spep":1},"f":[3,0,10]}',
  prbp: '{"r":{"prbp":0},"f":[3,0,10]}',
  fstk: '{"r":{"fstk":900},"f":[3,0,10]}',
  os: '{"r":{"os":0},"f":[3,0,10]}',
  spph: '{"r":{},"f":[3,17,10]}',
  stat: '{"r":{"stat":1},"f":[3,0,10]}',
  hold: '{"r":{"hold":0},"f":[3,0,10]}',
  vel: '{"r":{"vel":0},"f":[3,0,10]}',
  qr: '{"r":{"qr":32},"f":[3,0,10]}',
  ex: '{"r":{"ex":1},"f":[3,0,10]}',
  posx: '{"r":{"posx":12.5},"f":[3,0,10]}',
  mpo: '{"r":{"mpo":{"x":3.5,"y":0,"z":0,"a":0,"b":0,"c":0}},"f":[3,0,10]}',
  // The rest of the connect-time state read (amendment 2026-11-02).
  home: '{"r":{"home":0},"f":[3,0,10]}',
  hom: '{"r":{"hom":{"x":0,"y":0,"z":0}},"f":[3,0,10]}',
  coor: '{"r":{"coor":1},"f":[3,0,10]}',
  dist: '{"r":{"dist":0},"f":[3,0,10]}',
  tool: '{"r":{"tool":0},"f":[3,0,10]}',
  pos: '{"r":{"pos":{"x":12.5,"y":0,"z":0}},"f":[3,0,10]}',
  ofs: '{"r":{"ofs":{"x":0,"y":0,"z":0}},"f":[3,0,10]}',
  g92: '{"r":{"g92":{"x":0,"y":0,"z":0}},"f":[3,0,10]}',
  g28: '{"r":{"g28":{"x":0,"y":0,"z":0}},"f":[3,0,10]}',
  g30: '{"r":{"g30":{"x":0,"y":0,"z":0}},"f":[3,0,10]}',
  spe: '{"r":{"spe":0},"f":[3,0,10]}',
  spc: '{"r":{"spc":0},"f":[3,0,10]}',
  spd: '{"r":{"spd":0},"f":[3,0,10]}',
  sps: '{"r":{"sps":0},"f":[3,0,10]}',
  cof: '{"r":{"cof":0},"f":[3,0,10]}',
  com: '{"r":{"com":0},"f":[3,0,10]}',
  sv: '{"r":{"sv":1},"f":[3,0,10]}',
  si: '{"r":{"si":250},"f":[3,0,10]}',
  // No heartbeat on this scripted board.
  rt: '{"r":{},"f":[3,100,10]}',
};

/** A Transport that answers GETs like an idle edge-next board, and whose stream the test can end or fail. */
export class BoardTransport implements Transport {
  readonly opened: TransportOpenOptions[] = [];
  readonly writes: string[] = [];
  readonly precheckWrites: string[] = [];
  closed = 0;
  failOpen: Error | undefined;
  silent = false;
  #info: TransportInfo;
  #queue: (Uint8Array | Error | null)[] = [];
  #wake: (() => void) | undefined;
  readonly #disconnect: (() => void)[] = [];
  /** When set, close() waits for it. */
  closeGate: Promise<void> | undefined;

  readonly #answers: Record<string, string>;

  constructor(info: TransportInfo = { kind: 'sim', usbVendorId: 0x0403, usbProductId: 0x6015 }, answers: Readonly<Record<string, string>> = EN) {
    this.#info = info;
    // Probe Z reads its settings once at connect on a 450.02+ board (SAFETY §4.5c): a Z-min probe input, as stock.
    const probe = Object.fromEntries(['xsn', 'xsx', 'ysn', 'ysx', 'zsn', 'zsx', 'asn', 'asx', 'prbp', 'zjh'].map((k) => [k, `{"r":{"${k}":${k === 'zsn' ? 4 : k === 'zjh' ? 40 : 0}},"f":[3,0,10]}`]));
    this.#answers = { unit: '{"r":{"unit":1},"f":[3,0,10]}', xvm: '{"r":{"xvm":16000},"f":[3,0,10]}', g92: '{"r":{"g92":{"x":0,"y":0,"z":0,"a":0}},"f":[3,0,10]}', ...probe, ...answers };
  }
  info(): TransportInfo {
    return this.#info;
  }
  async open(options: TransportOpenOptions): Promise<void> {
    if (this.failOpen !== undefined) throw this.failOpen;
    this.opened.push(options);
  }
  async writeLine(line: Uint8Array): Promise<void> {
    const text = new TextDecoder().decode(line);
    if (text === '\x1b' || text === 'S' || text === '\n') {
      this.precheckWrites.push(text);
      if (text === '\n' && !this.silent) queueMicrotask(() => this.feed('{"r":{},"f":[3,102,10]}\n'));
      return;
    }
    this.writes.push(text);
    // The status report list (amendment 2026-11-02): replaced, answered with its values, read back by {"sr":null}.
    const list = /^\{sr:\{(.*)\}\}\n$/.exec(text);
    if (list !== null && !this.silent) {
      const body = `{${(list[1] as string).split(',').map((p) => p.split(':')[0] as string).map((k) => `"${k}":${k === 'coor' || k === 'unit' || k === 'stat' ? 1 : k === 'qr' ? 32 : k === 'mpox' ? 3.5 : 0}`).join(',')}}`;
      this.#answers['sr'] = `{"r":{"sr":${body}},"f":[3,0,10]}`;
      queueMicrotask(() => this.feed(`{"r":{"sr":${body}},"f":[3,0,10]}\n`));
      return;
    }
    const set = /^\{"([a-z0-9_]+)":(-?[0-9.]+)\}\n$/.exec(text);
    if (set !== null && !this.silent) {
      // A settings write: stored, echoed (read back by the next GET).
      const [, key, value] = set as unknown as [string, string, string];
      this.#answers[key] = `{"r":{"${key}":${value}},"f":[3,0,10]}`;
      queueMicrotask(() => this.feed(`{"r":{"${key}":${value}},"f":[3,0,10]}\n`));
      return;
    }
    const m = /^\{"?([^":]+)"?:null\}\n$/.exec(text);
    const reply = m === null || this.silent ? undefined : this.#answers[m[1] as string];
    if (reply !== undefined) queueMicrotask(() => this.feed(`${reply}\n`));
  }
  get readable(): AsyncIterable<Uint8Array> {
    const next = async (): Promise<IteratorResult<Uint8Array>> => {
      for (;;) {
        const item = this.#queue.shift();
        if (item === null) return { done: true, value: undefined };
        if (item instanceof Error) throw item;
        if (item !== undefined) return { done: false, value: item };
        await new Promise<void>((resolve) => (this.#wake = resolve));
      }
    };
    return { [Symbol.asyncIterator]: () => ({ next }) };
  }
  feed(data: string | Error | null): void {
    this.#queue.push(typeof data === 'string' ? new TextEncoder().encode(data) : data);
    this.#wake?.();
  }
  async close(): Promise<void> {
    this.closed += 1;
    if (this.closeGate !== undefined) await this.closeGate;
    this.feed(null);
  }
  onDisconnect(callback: () => void): void {
    this.#disconnect.push(callback);
  }
  disconnect(): void {
    for (const cb of this.#disconnect) cb();
    this.feed(new Error('NetworkError: The device has been lost.'));
  }
}

export function source(kind: TransportSource['kind'], make: () => Transport | null | Promise<never>): TransportSource & { requests: number; selectors: PortSelector[] } {
  const s = {
    kind,
    requests: 0,
    selectors: [] as PortSelector[],
    request: async (port: PortSelector) => {
      s.requests += 1;
      s.selectors.push(port);
      return make();
    },
  };
  return s;
}

export const settle = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** The port the window chose (an FTDI board, first in its granted list). */
export const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;
export const OPEN = { v: 3, kind: 'open', port: PORT } as const;
export const STATUS = { v: 3, kind: 'status' } as const;

export async function classifyWith(t: BoardTransport, host: MachineWorkerHost): Promise<{ mode: string; reason: string; dialectId: string | null }> {
  expect(await host.handle(OPEN)).toMatchObject({ ok: true, kind: 'open' });
  await settle();
  const status = await host.handle(STATUS);
  if (!status.ok || status.kind !== 'status') throw new Error('status refused');
  const c = status.status.session.classification;
  if (c === null) throw new Error('not classified');
  void t;
  return { mode: c.mode, reason: c.reason, dialectId: c.dialectId };
}
