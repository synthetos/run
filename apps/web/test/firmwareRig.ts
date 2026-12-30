import { expect } from 'vitest';
import type { PortSelector, TransportSource } from '@synthetos/machine';
import { SimTransport, type PortHolders } from './simTransport.ts';
import { sha256Hex } from '@synthetos/flasher';
import { settingsReadGroups } from '@synthetos/schema';
import type { FirmwareReleases } from '@synthetos/protocol';
import { FlashableBoard, SIM_IMAGES, SimEndpoint, VirtualClock, simHex, simImage, type SimImageName } from '@synthetos/testkit';
import { memoryBootloaderMarks } from '../src/machine-worker/bootloaderMark.ts';
import { FirmwareWorkerHost } from '../src/machine-worker/firmwareHost.ts';
import { firmwareReleaseFor } from '../src/machine-worker/firmwareRelease.ts';
import { MachineWorkerHost } from '../src/machine-worker/host.ts';
import { releaseFor } from '../src/machine-worker/motionFlag.ts';
import type { FlashBackupsPost, MachineReply, SnapshotMessage } from '../src/machine-worker/rpc.ts';

export const PORT: PortSelector = Object.freeze({ usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 });
export const ORIGIN = 'http://localhost:4173';


export async function sim(name: SimImageName) {
  const s = SIM_IMAGES[name];
  const hex = simHex(simImage(name));
  return { hex, sha256: await sha256Hex(hex), size: new TextEncoder().encode(hex).length, file: s.file, fb: s.build.fb };
}

export async function releaseList(minimumFb: number): Promise<FirmwareReleases> {
  const rel = async (name: SimImageName, recommended: boolean) => {
    const x = await sim(name);
    return { hv: 99, fb: x.fb, fv: 0.97, dialect: 'tinyg-en' as const, part: 'x192a3' as const, file: x.file, sha256: x.sha256, size: x.size, date: '2026-11-03', changelog: 'test', recommended, simulatorOnly: true, repo: null, tag: null };
  };
  return { env: 'staging', issuedMs: 0, expiresMs: Number.MAX_SAFE_INTEGER, boards: [{ hv: 99, minimumFb, releases: [await rel('newLayout', true), await rel('update', false), await rel('current', false)] }] };
}

export function rig(options: { readonly firmwareOnly?: boolean; readonly releases?: FirmwareReleases; readonly minimumFb?: number; readonly board?: ConstructorParameters<typeof FlashableBoard>[0]; readonly closeMs?: number } = {}) {
  const clock = new VirtualClock();
  const holders: PortHolders = { open: 0, most: 0 };
  const board = new FlashableBoard({ model: { bootMs: 50, eepromWriteMs: 0 }, linkBaud: 2_000_000, eeprom: { __layout: 10002, st: 1, zsn: 1 }, ...options.board });
  const endpoint = new SimEndpoint({ clock, device: board, link: { baudRate: 2_000_000, latencyMs: 0.2, coalesceMs: 2 } });
  const source: TransportSource = { kind: 'fake', request: async (p) => (p.grantIndex === 0 && endpoint.connected ? new SimTransport(endpoint, clock, holders, options.closeMs ?? 0) : null) };
  const marks = memoryBootloaderMarks();
  const makeHost = (firmwareOnly = false) => new (firmwareOnly ? FirmwareWorkerHost : MachineWorkerHost)(source, clock, { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130' }, {
    file: null,
    origin: ORIGIN,
    verify: async () => ({ approved: { environment: 'staging', builds: [{ channel: 'bench', dialect: 'tinyg-en', fb: 450.01, fbs: null, commit: 'e'.repeat(40), note: 't' }] }, channels: [] }),
    releases: async () => options.releases ?? await releaseList(options.minimumFb ?? 450.01),
  }, firmwareOnly ? firmwareReleaseFor(ORIGIN) : releaseFor(ORIGIN), marks);
  const host = makeHost(options.firmwareOnly ?? false);
  const posted: (SnapshotMessage | FlashBackupsPost)[] = [];
  void host.handle({ v: 3, kind: 'subscribe' }, { postMessage: (m) => posted.push(m) });
  const waitingOnRealWork = (k: number, done: () => boolean, end: number): boolean =>
    k < 200 && !done() && (clock.nextAt() === undefined || (clock.nextAt() as number) > end);
  /** Drives virtual time (and real tasks, for WebCrypto) until `done()` or the limit. */
  const until = async (done: () => boolean, maxMs = 600_000): Promise<boolean> => {
    const end = clock.now() + maxMs;
    for (let i = 0; i < 400_000; i++) {
      for (let k = 0; k < 30; k++) await Promise.resolve();
      if (done()) return true;
      if (i % 50 === 0) await new Promise((r) => setImmediate(r));
      if (done()) return true;
      const next = clock.nextAt();
      if (next === undefined || next > end) {
        // Nothing on the virtual clock: real work may still be pending (WebCrypto). Give it real time.
        for (let k = 0; waitingOnRealWork(k, done, end); k++) await new Promise((r) => setTimeout(r, 1));
        if (done()) return true;
        const again = clock.nextAt();
        if (again === undefined || again > end) {
          if (next !== undefined && next > end) clock.advanceTo(end);
          return false;
        }
        continue;
      }
      clock.advanceTo(next);
    }
    return done();
  };
  const call = async (request: unknown): Promise<MachineReply> => {
    let reply: MachineReply | undefined;
    void host.handle(request).then((r) => (reply = r));
    await until(() => reply !== undefined);
    return reply as MachineReply;
  };
  const backupsPost = (): FlashBackupsPost | undefined => posted.filter((m): m is FlashBackupsPost => m.kind === 'flashBackups').at(-1);
  const readAll = async (): Promise<void> => {
    const tokens = settingsReadGroups('tinyg-en').map((g) => g.token);
    for (let i = 0; i < tokens.length; i += 30) await call({ v: 3, kind: 'read', tokens: tokens.slice(i, i + 30) });
    await until(() => tokens.every((t) => host.session.snapshot.values[t] !== undefined) && host.session.state.queue.length === 0 && host.session.state.writing === null, 60_000);
  };
  const connect = async (trusted?: unknown[]): Promise<void> => {
    const reply = await call({ v: 3, kind: 'open', port: PORT, boardId: null, previousSessionEnded: false, ...(trusted === undefined ? {} : { trusted }) });
    expect(reply, JSON.stringify(reply)).toMatchObject({ ok: true });
    await until(() => host.session.snapshot.classification !== null && host.session.snapshot.base !== 'READING' && host.session.snapshot.base !== 'IDENTIFYING', 30_000);
    await until(() => false, 3000);
  };
  return { marks, makeHost, clock, board, endpoint, host, posted, until, call, backupsPost, readAll, connect, holders };
}

export type Rig = ReturnType<typeof rig>;

export async function flash(r: Rig, name: SimImageName, baseline: Readonly<Record<string, number | string>> | null, kind: 'release' | 'custom' = 'release'): Promise<void> {
  return flashFixture(r, { ...await sim(name), hv: 99 }, baseline, kind);
}

export async function flashFixture(
  r: Rig, x: { hex: string; sha256: string; file: string; fb: number; hv: number },
  baseline: Readonly<Record<string, number | string>> | null, kind: 'release' | 'custom',
): Promise<void> {
  const source = kind === 'release' ? { kind: 'release', hv: x.hv, fb: x.fb, file: x.file } : { kind: 'custom', name: x.file, confirmed: true };
  const begin = await r.call({ v: 3, kind: 'flash', command: { op: 'begin', source, hex: x.hex, sha256: x.sha256, settingsBackup: baseline === null ? 'unreadable' : 'saved', baseline, recovery: false } });
  expect(begin).toMatchObject({ ok: true });
  expect(await r.until(() => r.backupsPost() !== undefined)).toBe(true);
  const b = r.backupsPost() as FlashBackupsPost;
  // Nothing was written before the page stored the backups.
  expect(r.board.xboot.pageWrites).toEqual([]);
  expect(b.backups.eeprom.length).toBe(0x800);
  expect(b.backups.hex.startsWith(':')).toBe(true);
  expect(await r.call({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256: b.backups.sha256 } })).toMatchObject({ ok: true });
  expect(await r.until(() => r.host.flash.view?.phase === 'done' || r.host.flash.view?.phase === 'failed')).toBe(true);
}

/** One line of a `{t, dir, hex}` transcript. */
export interface WireLine {
  readonly t: number;
  readonly dir: 'tx' | 'rx';
  readonly hex: string;
}

export async function flashLines(r: Rig): Promise<WireLine[]> {
  const reply = await r.call({ v: 3, kind: 'transcript' });
  if (!reply.ok || reply.kind !== 'transcript' || reply.flash === undefined) throw new Error('no flash transcript');
  return reply.flash.jsonl
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as WireLine);
}
