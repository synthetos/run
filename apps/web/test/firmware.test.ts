import { confirmFirmwareRestore } from '../src/update/restoreConfirmation.ts';
import { memoryDeviceSafety } from '../src/live/deviceSafety.ts';
import { previousSessionEnded } from '../src/live/liveMarker.ts';
import { openRequest } from '../src/live/openPort.ts';
/**
 * The firmware update in the machine worker, against the test kit's flashable
 * board (SAFETY §4.8 as amended 2026-11-03; T-S123, T-S125, T-S126):
 * - a full update with a new EEPROM layout: backups posted and confirmed
 *   before the first write, the reconnect on the same port, the version check;
 * - the post-flash lock: the compare, the required restore (only the backup's
 *   values for the keys that differ), the switch check that unlocks only after
 *   each configured input was read open and closed;
 * - the old-firmware gate; a second flash, Connect and Disconnect refused
 *   while one runs; recovery after an interrupted flash;
 * - trusted custom builds: per board and per image, and read-only without.
 */
import commandModeFixture from '../../../packages/testkit/fixtures/xboot-command-mode.json';
import { describe, expect, it } from 'vitest';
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
import { extraApprovals, parseTrustedBuild } from '../src/machine-worker/approval.ts';
import type { FlashBackupsPost, MachineReply, SnapshotMessage } from '../src/machine-worker/rpc.ts';

const PORT: PortSelector = Object.freeze({ usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 });
const ORIGIN = 'http://localhost:4173';


async function sim(name: SimImageName) {
  const s = SIM_IMAGES[name];
  const hex = simHex(simImage(name));
  return { hex, sha256: await sha256Hex(hex), size: new TextEncoder().encode(hex).length, file: s.file, fb: s.build.fb };
}

async function releaseList(minimumFb: number): Promise<FirmwareReleases> {
  const rel = async (name: SimImageName, recommended: boolean) => {
    const x = await sim(name);
    return { hv: 99, fb: x.fb, fv: 0.97, dialect: 'tinyg-en' as const, part: 'x192a3' as const, file: x.file, sha256: x.sha256, size: x.size, date: '2026-11-03', changelog: 'test', recommended, simulatorOnly: true, repo: null, tag: null };
  };
  return { env: 'staging', issuedMs: 0, expiresMs: Number.MAX_SAFE_INTEGER, boards: [{ hv: 99, minimumFb, releases: [await rel('newLayout', true), await rel('update', false), await rel('current', false)] }] };
}

function rig(options: { readonly firmwareOnly?: boolean; readonly releases?: FirmwareReleases; readonly minimumFb?: number; readonly board?: ConstructorParameters<typeof FlashableBoard>[0]; readonly closeMs?: number } = {}) {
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
        for (let k = 0; k < 200 && !done() && (clock.nextAt() === undefined || (clock.nextAt() as number) > end); k++) await new Promise((r) => setTimeout(r, 1));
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

type Rig = ReturnType<typeof rig>;

async function flash(r: Rig, name: SimImageName, baseline: Record<string, number> | null, kind: 'release' | 'custom' = 'release'): Promise<void> {
  const x = await sim(name);
  const source = kind === 'release' ? { kind: 'release', hv: 99, fb: x.fb, file: x.file } : { kind: 'custom', name: x.file, confirmed: true };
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

describe('the firmware update in the worker', () => {
  it('detects an unmarked board in command mode without normal traffic; Start firmware waits for its banner', async () => {
    const r = rig({ board: { start: 'bootloader' } });
    r.endpoint.hostWrite(Uint8Array.from(commandModeFixture.preConnectBytes));
    r.clock.advance(commandModeFixture.settleMs);
    expect(r.board.xboot.mode).toBe(commandModeFixture.expectedMode);
    expect(await r.call({ v: 3, kind: 'open', port: PORT, boardId: null })).toMatchObject({ ok: false });
    expect(r.host.flash.view?.bootloader).toEqual({ startAllowed: true });
    expect(r.host.session.snapshot.base).toBe('NOT_CONNECTED');
    expect((await r.marks.find(PORT))?.kind).toBe('detected');
    const wire = r.host.flash.flashTranscript()?.jsonl ?? '';
    expect(wire).toContain('"hex":"1b"'); expect(wire).toContain('"hex":"53"');
    expect(wire).not.toContain('7b');
    await r.until(() => false, 3000);
    expect(r.board.xboot.mode).toBe('command');
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'startFirmware' } })).toMatchObject({ ok: true });
    expect(r.host.session.snapshot.identity?.fb).toBe(450.01);
    expect(await r.marks.find(PORT)).toBeNull();
    expect(r.board.xboot.eraseCount).toBe(0);
  }, 60_000);

  it('requires a supported, explicit hardware confirmation before updating an unidentified bootloader', async () => {
    // Metadata only: this test confirms hardware selection, never flashes a simulator image as real hardware.
    const list = await releaseList(450.01);
    const sample = list.boards[0]!;
    const real = { ...sample, hv: 8, releases: sample.releases.map(release => ({ ...release, hv: 8, simulatorOnly: false })) };
    const r = rig({ board: { start: 'bootloader' }, releases: { ...list, boards: [...list.boards, real] } });
    await r.call({ v: 3, kind: 'open', port: PORT, boardId: null });
    expect(r.host.flash.view?.board).toBeNull();
    for (const hv of [7, 99]) expect(await r.call({ v: 3, kind: 'flash', command: { op: 'bootloaderHardware', hv } })).toMatchObject({ ok: false });
    const put = r.marks.put;
    r.marks.put = async () => { throw new Error('storage failure'); };
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'bootloaderHardware', hv: 8 } })).toMatchObject({ ok: false });
    expect(r.host.flash.view?.board).toBeNull();
    r.marks.put = put;
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'bootloaderHardware', hv: 8 } })).toMatchObject({ ok: true });
    expect(r.host.flash.view?.board).toEqual({ id: null, hv: 8, fb: null, fv: null });
  }, 60_000);

  it('Start firmware timeout becomes a failed-flash mark; another Start can never send E', async () => {
    const r = rig({ board: { start: 'bootloader', model: { bootMs: 60_000, eepromWriteMs: 0 } } });
    await r.call({ v: 3, kind: 'open', port: PORT, boardId: null });
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'startFirmware' } })).toMatchObject({ ok: false });
    expect((await r.marks.find(PORT))?.kind).toBe('failed');
    expect(r.host.flash.view?.bootloader).toEqual({ startAllowed: false });
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'startFirmware' } })).toMatchObject({ ok: false, message: expect.stringContaining('not allowed') });
    expect(r.host.session.snapshot.base).toBe('NOT_CONNECTED');
  }, 60_000);

  it('updates across an EEPROM layout change, then locks jobs, jog and writes until the restore and the switch check', async () => {
    const r = rig();
    await r.connect();
    expect(r.host.session.snapshot.identity?.fb).toBe(450.01);
    await r.readAll();
    // A second flash while one runs is refused; so are Connect and Disconnect.
    await flash(r, 'newLayout', { st: 1, zsn: 1, spph: 1, spde: 10, coph: 1 });
    const view = r.host.flash.view;
    expect(view).toMatchObject({ phase: 'done', wrote: true, versionCheck: { expected: 451, reported: 451, ok: true } });
    expect(r.board.xboot.eraseCount).toBe(0);
    expect(r.board.build?.fb).toBe(451);
    expect(r.host.session.snapshot.identity?.fb).toBe(451);
    expect(r.host.flash.postFlash).toMatchObject({ phase: 'awaitingRead', boardId: 'SIM-EN-0001' });
    // Locked: a jog and a settings write the restore does not need are refused by the worker.
    expect(await r.call({ v: 3, kind: 'motion', command: { op: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } })).toMatchObject({ ok: false, code: 'denied' });
    await r.readAll();
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'compare' } })).toMatchObject({ ok: true });
    const post = r.host.flash.postFlash;
    expect(post?.phase).toBe('restoreRequired');
    expect(post?.differences.map((d) => d.key).sort()).toEqual(['st', 'zsn']);
    expect(post?.restoreNotes).toEqual(['Not on 450.05: spindle and coolant pause on hold was removed']);
    expect(post?.switchesChanged).toBe(true);
    expect(await r.call({ v: 3, kind: 'settingWrite', key: 'xvm', value: 1234 })).toMatchObject({ ok: false, code: 'denied' });
    expect(await r.call({ v: 3, kind: 'settingWrite', key: 'st', value: 0 })).toMatchObject({ ok: false, code: 'denied' });
    // The restore: only the backup's values.
    // The board reset: the position is untrusted (UNKNOWN) until the user confirms the machine; that moves nothing.
    expect(await r.call({ v: 3, kind: 'motion', command: { op: 'positionVerify' } })).toMatchObject({ ok: true });
    for (const [key, value] of [['st', 1], ['zsn', 1]] as const) {
      const w = await r.call({ v: 3, kind: 'settingWrite', key, value });
      expect(w, key).toMatchObject({ ok: true });
      await r.until(() => r.host.session.snapshot.settingWrite?.phase === 'done', 30_000);
      expect(r.host.session.snapshot.settingWrite?.outcome, key).toBe('verified');
    }
    await r.readAll();
    await r.call({ v: 3, kind: 'flash', command: { op: 'compare' } });
    expect(r.host.flash.postFlash?.phase).toBe('switchCheck');
    expect(r.host.flash.postFlash?.inputs.map((i) => i.input)).toEqual([5]);
    expect(await r.call({ v: 3, kind: 'motion', command: { op: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } })).toMatchObject({ ok: false, message: 'Check your limit switches. The update changed the switch settings.' });
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'switchCheckDone' } })).toMatchObject({ ok: false });
    // The user presses and releases Z min: the worker's own reads see it closed and open.
    r.board.setInput(5, true);
    await r.call({ v: 3, kind: 'read', tokens: ['in'] });
    await r.until(() => false, 300);
    r.board.setInput(5, false);
    await r.call({ v: 3, kind: 'read', tokens: ['in'] });
    await r.until(() => false, 300);
    expect(r.host.flash.postFlash?.inputs[0]).toMatchObject({ seenOpen: true, seenClosed: true });
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'switchCheckDone' } })).toMatchObject({ ok: true });
    expect(r.host.flash.postFlash?.phase).toBe('clear');
    expect(r.host.flash.lockReason('motion')).toBeNull();
    const snap = r.posted.filter((m): m is SnapshotMessage => m.kind === 'snapshot').at(-1);
    expect(snap?.flasher).toBe(true);
    expect(snap?.simulated).toBe(true);
  }, 120_000);

  it('refuses a second flash, Connect and Disconnect while one runs; cancel before writing leaves the board untouched', async () => {
    const r = rig();
    await r.connect();
    const x = await sim('update');
    const begin = { v: 3, kind: 'flash', command: { op: 'begin', source: { kind: 'release', hv: 99, fb: x.fb, file: x.file }, hex: x.hex, sha256: x.sha256, settingsBackup: 'saved', baseline: { st: 1 }, recovery: false } };
    expect(await r.call(begin)).toMatchObject({ ok: true });
    expect(await r.call(begin)).toMatchObject({ ok: false, message: 'A firmware update is already running.' });
    expect(await r.call({ v: 3, kind: 'close' })).toMatchObject({ ok: false });
    expect(await r.call({ v: 3, kind: 'open', port: PORT, boardId: null, previousSessionEnded: false })).toMatchObject({ ok: false });
    await r.until(() => r.backupsPost() !== undefined);
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256: 'f'.repeat(64) } })).toMatchObject({ ok: false });
    await r.until(() => r.host.flash.view?.phase === 'failed');
    expect(r.host.flash.view).toMatchObject({ phase: 'failed', wrote: false });
    expect(r.board.xboot.pageWrites).toEqual([]);
    await r.until(() => false, 1000);
    expect(r.board.state).toBe('bootloader');
    expect(r.board.build?.fb).toBe(450.01);
    expect(await r.marks.find(PORT)).not.toBeNull();
    const fresh = r.makeHost();
    let reply: MachineReply | undefined;
    void fresh.handle({ v: 3, kind: 'open', port: PORT, boardId: null, previousSessionEnded: false }).then(v => { reply = v; });
    await r.until(() => reply !== undefined);
    expect(reply).toMatchObject({ ok: false });
    expect(fresh.flash.view, JSON.stringify(reply) + fresh.flash.flashTranscript()?.jsonl).toMatchObject({ recoveryOffered: true });
    expect(fresh.session.snapshot.base).toBe('NOT_CONNECTED');
    expect(await r.marks.find(PORT)).not.toBeNull();
    expect(r.board.xboot.eraseCount).toBe(0);
  }, 60_000);

  it('refuses a release for other hardware, a hash that differs, and a firmware backup of another board', async () => {
    const r = rig();
    await r.connect();
    const x = await sim('update');
    const begin = (source: unknown, sha256 = x.sha256) => r.call({ v: 3, kind: 'flash', command: { op: 'begin', source, hex: x.hex, sha256, settingsBackup: 'saved', baseline: null, recovery: false } });
    expect(await begin({ kind: 'release', hv: 8, fb: x.fb, file: x.file })).toMatchObject({ ok: false });
    expect(await begin({ kind: 'release', hv: 99, fb: x.fb, file: x.file }, 'a'.repeat(64))).toMatchObject({ ok: false });
    expect(await begin({ kind: 'backup', boardId: 'ANOTHER', fb: 450.01 })).toMatchObject({ ok: false, message: expect.stringContaining('another board') });
    expect(await begin({ kind: 'custom', name: 'x.hex', confirmed: false })).toMatchObject({ ok: false });
    expect(r.board.state).toBe('app');
  }, 60_000);

  it('the old-firmware gate: below the minimum, identified and readable, but jog, jobs and settings writes are refused', async () => {
    const r = rig({ minimumFb: 450.02 });
    await r.connect();
    const snap = r.posted.filter((m): m is SnapshotMessage => m.kind === 'snapshot').at(-1);
    expect(snap?.oldFirmware).toEqual({ fb: 450.01, minimumFb: 450.02 });
    expect(await r.call({ v: 3, kind: 'motion', command: { op: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } })).toMatchObject({ ok: false, message: expect.stringContaining('older than the minimum') });
    expect(await r.call({ v: 3, kind: 'settingWrite', key: 'xvm', value: 1000 })).toMatchObject({ ok: false });
    expect(await r.call({ v: 3, kind: 'job', command: { op: 'load', name: 'a.nc', text: 'G0 X1\n', c22: false } })).toMatchObject({ ok: false });
    expect(await r.call({ v: 3, kind: 'read', tokens: ['xvm'] })).toMatchObject({ ok: true });
    await r.readAll();
    // An update clears it.
    await flash(r, 'update', { st: 1 });
    expect(r.host.session.snapshot.identity?.fb).toBe(450.02);
    const after = r.posted.filter((m): m is SnapshotMessage => m.kind === 'snapshot').at(-1);
    expect(after?.oldFirmware).toBeNull();
  }, 120_000);

  it('recovery: USB pulled mid-flash leaves no application; replugged in the countdown, the same image is flashed', async () => {
    const r = rig();
    await r.connect();
    const x = await sim('update');
    await r.call({ v: 3, kind: 'flash', command: { op: 'begin', source: { kind: 'release', hv: 99, fb: x.fb, file: x.file }, hex: x.hex, sha256: x.sha256, settingsBackup: 'saved', baseline: { st: 1 }, recovery: false } });
    await r.until(() => r.backupsPost() !== undefined);
    await r.call({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256: (r.backupsPost() as FlashBackupsPost).backups.sha256 } });
    await r.until(() => r.board.xboot.pageWrites.length >= 20);
    r.endpoint.disconnect('USB pulled');
    await r.until(() => r.host.flash.view?.phase === 'failed');
    expect(r.host.flash.view).toMatchObject({ phase: 'failed', wrote: true, recoveryOffered: true });
    expect(await r.marks.find(PORT)).not.toBeNull();
    await r.until(() => false, 20_000);
    expect(r.board.state).toBe('bootloader');
    expect(r.board.build).toBeNull();
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'recover' } })).toMatchObject({ ok: true });
    await r.until(() => r.host.flash.view?.countdown !== null && r.host.flash.view?.countdown !== undefined);
    expect(r.host.flash.view?.phase).toBe('recovery');
    r.endpoint.reconnect();
    r.board.powerCycle();
    const firstId = (r.backupsPost() as FlashBackupsPost).backups.id;
    await r.until(() => r.backupsPost()?.backups.id !== firstId);
    await r.call({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256: (r.backupsPost() as FlashBackupsPost).backups.sha256 } });
    await r.until(() => r.host.flash.view?.phase === 'done' || r.host.flash.view?.phase === 'failed');
    expect(r.host.flash.view?.message ?? r.host.flash.view?.phase).toBe('done');
    expect(r.board.build?.fb).toBe(450.02);
    expect(r.board.xboot.eraseCount).toBe(0);
  }, 180_000);

  it.each(['enter', 'identify', 'backup', 'write', 'verify', 'final', 'crc', 'exit'])('keeps the durable mark when the port is lost in %s', async phase => {
    const r = rig(); await r.connect();
    let interrupted = false;
    r.host.flashListener = () => {
      if (!interrupted && r.host.flash.view?.phase === phase) { interrupted = true; r.endpoint.disconnect('interrupted'); }
    };
    const x = await sim('update');
    await r.call({ v: 3, kind: 'flash', command: { op: 'begin', source: { kind: 'release', hv: 99, fb: x.fb, file: x.file }, hex: x.hex, sha256: x.sha256, settingsBackup: 'saved', baseline: {}, recovery: false } });
    await r.until(() => r.backupsPost() !== undefined || r.host.flash.view?.phase === 'failed');
    if (r.backupsPost()) await r.call({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256: (r.backupsPost() as FlashBackupsPost).backups.sha256 } });
    await r.until(() => r.host.flash.view?.phase === 'failed');
    expect(interrupted).toBe(true);
    expect(await r.marks.find(PORT)).not.toBeNull();
    expect(r.host.session.snapshot.base).toBe('NOT_CONNECTED');
    expect(r.board.xboot.eraseCount).toBe(0);
  }, 60_000);

  it.each(['matching', 'different', 'unknown'] as const)('a late banner clears only its own board mark (%s id); silence never unlocks the session', async identity => {
    // The banner comes 70 s after the exit: past the 30 s post-flash wait and the first 30 s Connect wait (ends at 60 s).
    const r = rig({ board: { model: { bootMs: 70_000, eepromWriteMs: 0 } } }); await r.connect();
    await flash(r, 'update', {});
    expect(r.host.flash.view).toMatchObject({ phase: 'failed' });
    expect(r.host.flash.view?.message).toContain('Press Connect, then press Reset on the board when Run asks.');
    expect(await r.marks.find(PORT)).not.toBeNull();
    expect(r.host.session.snapshot.base).toBe('NOT_CONNECTED');
    const original = await r.marks.find(PORT);
    if (original === null) throw new Error('missing failed-flash mark');
    const boardId = identity === 'matching' ? original.boardId : identity === 'different' ? 'ANOTHER-BOARD' : null;
    await r.marks.clear(original);
    await r.marks.put({ ...original, boardId });
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'reconnect' } })).toMatchObject({ ok: false });
    expect(await r.marks.find(PORT)).not.toBeNull();
    // The board is still booting (it hears nothing): the AVR109 check and the one line end go unanswered.
    expect((await flashLines(r)).filter(line => line.dir === 'tx').map(line => line.hex)).toEqual(['1b', '53', '0a']);
    await r.until(() => false, 5000);
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'reconnect' } })).toMatchObject({ ok: true });
    if (identity === 'different') expect(await r.marks.find(PORT)).toMatchObject({ nonce: original.nonce, boardId: 'ANOTHER-BOARD' });
    else expect(await r.marks.find(PORT)).toBeNull();
    expect(r.host.session.snapshot.identity?.fb).toBe(450.02);
    expect(r.holders.most).toBe(1);
  }, 60_000);

  it('custom firmware: read-only afterwards; trusted on its board it is approved, never on another board', async () => {
    const r = rig();
    await r.connect();
    await flash(r, 'custom', { st: 1 }, 'custom');
    expect(await r.marks.find(PORT)).toBeNull();
    expect(r.host.session.snapshot.identity?.fb).toBe(450.9);
    expect(r.host.session.snapshot.overlays).toContain('READ_ONLY');
    const installed = r.host.flash.installed('SIM-EN-0001');
    expect(installed?.sha256).toBe((await sim('custom')).sha256);
    expect(await r.call({ v: 3, kind: 'close' })).toMatchObject({ ok: true });
    const trust = { boardId: 'SIM-EN-0001', sha256: installed?.sha256, dialect: 'tinyg-en', fb: 450.9, fbs: null, name: SIM_IMAGES.custom.file };
    // Let the old connection's reports drain; this test exercises trust, not stale-reply rejection.
    r.board.powerCycle();
    await r.until(() => r.board.state === 'app', 10_000);
    await r.until(() => false, 1000);
    await r.connect([trust]);
    expect(r.host.session.snapshot.classification).toMatchObject({ mode: 'full', approvalSource: 'trusted' });
    expect(r.host.session.snapshot.overlays).not.toContain('READ_ONLY');
    expect(await r.call({ v: 3, kind: 'close' })).toMatchObject({ ok: true });
    // A fresh start of the board (its RAM heartbeat off), so the next link starts at a line boundary.
    r.board.powerCycle();
    await r.until(() => r.board.state === 'app', 10_000);
    await r.until(() => false, 1000);
    await r.connect([{ ...trust, boardId: 'ANOTHER-BOARD' }]);
    expect(r.host.session.snapshot.overlays).toContain('READ_ONLY');
  }, 120_000);
});

/** One line of a `{t, dir, hex}` transcript. */
interface WireLine {
  readonly t: number;
  readonly dir: 'tx' | 'rx';
  readonly hex: string;
}

async function beginUpdate(r: Rig): Promise<void> {
  const x = await sim('update');
  const begin = await r.call({ v: 3, kind: 'flash', command: { op: 'begin', source: { kind: 'release', hv: 99, fb: x.fb, file: x.file }, hex: x.hex, sha256: x.sha256, settingsBackup: 'saved', baseline: { st: 1 }, recovery: false } });
  expect(begin).toMatchObject({ ok: true });
}

async function flashLines(r: Rig): Promise<WireLine[]> {
  const reply = await r.call({ v: 3, kind: 'transcript' });
  if (!reply.ok || reply.kind !== 'transcript' || reply.flash === undefined) throw new Error('no flash transcript');
  return reply.flash.jsonl
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as WireLine);
}

describe('when the bootloader does not answer (bench 2, 2026-11-09)', () => {
  it('the bridge holds run\'s bytes while xboot runs: 10 s of ESC and S, nothing back; the transcript and the message say so', async () => {
    const r = rig({ board: { line: { bridgeHoldsHostBytesInBootloader: true } } });
    await r.connect();
    await beginUpdate(r);
    expect(await r.until(() => r.host.flash.view?.phase === 'failed', 60_000)).toBe(true);
    const view = r.host.flash.view;
    // What the owner saw, and now what came back.
    expect(view?.message).toContain('did not answer within 10 s');
    expect(view?.message).toContain('Run received no bytes on the bootloader link');
    expect(view).toMatchObject({ wrote: false, recoveryOffered: true });
    // The board as the session read it before the update, for the page while the session is closed.
    expect(view?.board).toEqual({ id: 'SIM-EN-0001', hv: 99, fb: 450.01, fv: 0.97 });
    expect(r.backupsPost()).toBeUndefined();
    // The board did reset into xboot (60 s window) and goes back to its firmware only when the window ends.
    expect(r.board.state).toBe('bootloader');
    await r.until(() => r.board.state === 'app', 70_000);
    expect(r.board.build?.fb).toBe(450.01);
    // The flash transcript: ESC and S alternately for 10 s, starting after the session's port closed; no byte back.
    const lines = await flashLines(r);
    const tx = lines.filter((l) => l.dir === 'tx');
    expect(lines.filter((l) => l.dir === 'rx')).toEqual([]);
    expect(tx[0]).toMatchObject({ hex: '1b' });
    expect(tx[1]).toMatchObject({ hex: '53' });
    expect((tx[0] as WireLine).t).toBeGreaterThanOrEqual(300);
    expect(new Set(tx.map((l) => l.hex))).toEqual(new Set(['1b', '53']));
    expect((tx.at(-1) as WireLine).t - (tx[0] as WireLine).t).toBeGreaterThanOrEqual(9_500);
  }, 120_000);

  it('the reset comes back in the firmware: its banner arrives on the bootloader link; the message says what it sent', async () => {
    // A banner that comes after the port reopened (300 ms). One that comes sooner is lost with the closed port, and
    // the firmware answers neither ESC nor S: then this case also reads "Nothing came back".
    const r = rig({ board: { model: { bootMs: 800, eepromWriteMs: 0 }, line: { softwareResetRunsApplication: true } } });
    await r.connect();
    await beginUpdate(r);
    expect(await r.until(() => r.host.flash.view?.phase === 'failed', 60_000)).toBe(true);
    const message = r.host.flash.view?.message ?? '';
    expect(message).toContain('did not answer within 10 s');
    expect(message).toMatch(/The board sent \d+ bytes, none of them the bootloader's answer/);
    expect(message).toContain('the firmware may still be running');
    expect(r.board.state).toBe('app');
    const lines = await flashLines(r);
    expect(lines.some((l) => l.dir === 'rx')).toBe(true);
  }, 120_000);

  it('opens the port in bootloader role only after the session closed it, however long the close takes', async () => {
    const r = rig({ closeMs: 1500 });
    await r.connect();
    await flash(r, 'update', { st: 1 });
    expect(r.host.flash.view?.phase).toBe('done');
    expect(r.board.build?.fb).toBe(450.02);
    expect(r.holders.most).toBe(1);
  }, 120_000);
});

describe('approvals beyond the manifest', () => {
  it('a trusted build is strict, one board only, and nothing is added off staging or without the flasher', async () => {
    expect(parseTrustedBuild({ boardId: 'a', sha256: 'a'.repeat(64), dialect: 'tinyg-en', fb: 450.9, fbs: null, name: 'x.hex' })).not.toBeNull();
    for (const bad of [null, [], { boardId: '', sha256: 'a'.repeat(64), dialect: 'tinyg-en', fb: 1, fbs: null, name: 'x' }, { boardId: 'a', sha256: 'A'.repeat(64), dialect: 'tinyg-en', fb: 1, fbs: null, name: 'x' }, { boardId: 'a', sha256: 'a'.repeat(64), dialect: 'g2core-edge', fb: 1, fbs: null, name: 'x' }, { boardId: 'a', sha256: 'a'.repeat(64), dialect: 'tinyg-en', fb: 1, fbs: null, name: 'x', extra: 1 }]) {
      expect(parseTrustedBuild(bad)).toBeNull();
    }
    const releases = await releaseList(450.01);
    const base = { environment: 'staging' as const, builds: [] };
    const trusted = [{ boardId: 'B1', sha256: 'a'.repeat(64), dialect: 'tinyg-en' as const, fb: 450.9, fbs: null, name: 'x' }];
    const on = extraApprovals(base, { flasher: true, releases, simulated: true, trusted });
    expect(on.builds.filter((b) => b.source === 'release-list').every((b) => b.hv === 99)).toBe(true);
    expect(on.builds.find((b) => b.source === 'trusted')).toMatchObject({ boardId: 'B1', fb: 450.9 });
    expect(extraApprovals(base, { flasher: true, releases, simulated: false, trusted: [] }).builds).toEqual([]);
    expect(extraApprovals(base, { flasher: false, releases, simulated: true, trusted })).toBe(base);
    const prod = { environment: 'production' as const, builds: [] };
    expect(extraApprovals(prod, { flasher: true, releases, simulated: true, trusted })).toBe(prod);
  });
});

it('the open entry quarantines a persisted custom-image retry without admitting that image', async () => {
  const r = rig(); await r.connect();
  const x = await sim('custom');
  expect(await r.call({ v: 3, kind: 'flash', command: { op: 'begin', source: { kind: 'custom', name: x.file, confirmed: true }, hex: x.hex, sha256: x.sha256, settingsBackup: 'saved', baseline: {}, recovery: false } })).toMatchObject({ ok: true });
  await r.until(() => r.backupsPost() !== undefined);
  await r.call({ v: 3, kind: 'flash', command: { op: 'cancel' } });
  await r.until(() => r.host.flash.view?.phase === 'failed');
  expect(await r.marks.find(PORT)).not.toBeNull();
  const fresh = r.makeHost(true);
  let reply: MachineReply | undefined;
  void fresh.handle({ v: 3, kind: 'open', port: PORT, boardId: null, previousSessionEnded: false }).then(v => { reply = v; });
  await r.until(() => reply !== undefined);
  expect(reply).toMatchObject({ ok: false });
  expect(fresh.flash.view).toMatchObject({ recoveryOffered: false, bootloader: { startAllowed: false } });
  expect(await fresh.handle({ v: 3, kind: 'flash', command: { op: 'recover' } })).toMatchObject({ ok: false });
  expect(fresh.session.snapshot.base).toBe('NOT_CONNECTED');
  expect(await r.marks.find(PORT)).not.toBeNull();
  expect(r.board.xboot.pageWrites).toEqual([]);
}, 60_000);

it('open-page restore confirmation does not verify position for a later workspace connection to the same board', async () => {
  const r = rig({ firmwareOnly: true });
  const firmware = r.host;
  const store = memoryDeviceSafety();
  const callHost = async (host: typeof firmware, request: unknown): Promise<MachineReply> => {
    let result: MachineReply | undefined;
    void host.handle(request).then(reply => { result = reply; });
    expect(await r.until(() => result !== undefined, 30_000)).toBe(true);
    return result!;
  };
  await r.connect();
  await flash(r, 'newLayout', { st: 1, zsn: 1 });
  const id = firmware.session.snapshot.identity!.id!;
  expect(firmware.session.snapshot.overlays).toContain('UNKNOWN');
  await r.readAll();
  expect(firmware.flash.compare()).toMatchObject({ ok: true });
  expect(firmware.flash.postFlash?.phase).toBe('restoreRequired');
  const before = firmware.session.snapshot.sent;
  expect(await confirmFirmwareRestore(store, async () => {
    const result = await callHost(firmware, { v: 3, kind: 'flash', command: { op: 'restorePositionVerify' } });
    return result.ok ? null : result.message;
  })).toBeNull();
  expect(firmware.session.snapshot.overlays).not.toContain('UNKNOWN');
  expect(firmware.session.snapshot.sent).toEqual(before);
  expect(await r.until(() => firmware.session.state.expected.length === 0 && firmware.session.state.queue.length === 0 && firmware.session.state.writing === null, 30_000)).toBe(true);
  expect(await callHost(firmware, { v: 3, kind: 'close' })).toMatchObject({ ok: true });
  // Let already-transmitted bytes leave the simulated UART before the new page opens its port.
  await r.until(() => false, 1000);

  // New workspace worker, same physical simulated board and durable quarantine store.
  const workspace = r.makeHost();
  expect(await previousSessionEnded(store, false)).toBe(true);
  expect(await callHost(workspace, openRequest(PORT, await previousSessionEnded(store, false)))).toMatchObject({ ok: true });
  const connected = await r.until(() => workspace.session.snapshot.classification !== null && workspace.session.snapshot.base === 'CONNECTED_UNKNOWN', 30_000);
  expect(connected, JSON.stringify({ base: workspace.session.snapshot.base, overlays: workspace.session.snapshot.overlays, classification: workspace.session.snapshot.classification, notices: workspace.session.snapshot.notices, fault: workspace.session.state.fault })).toBe(true);
  expect(workspace.session.snapshot.identity?.id).toBe(id);
  expect(workspace.session.snapshot.overlays).toContain('UNKNOWN');
  expect(await callHost(workspace, { v: 3, kind: 'motion', command: { op: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 100 } })).toMatchObject({ ok: false });
  expect(await callHost(workspace, { v: 3, kind: 'motion', command: { op: 'positionVerify' } })).toMatchObject({ ok: true });
  expect(workspace.session.snapshot.overlays).not.toContain('UNKNOWN');
  expect(await callHost(workspace, { v: 3, kind: 'close' })).toMatchObject({ ok: true });
});

// The mark records whether the update wrote, committed before the first page (a restored Recovery card reads it).
it.each([['backup', false], ['write', true]] as const)('the mark of an update lost in %s records wrote: %s', async (phase, wrote) => {
  const r = rig(); await r.connect();
  let lost = false;
  r.host.flashListener = () => {
    if (!lost && r.host.flash.view?.phase === phase) { lost = true; r.endpoint.disconnect('USB pulled'); }
  };
  const x = await sim('update');
  await r.call({ v: 3, kind: 'flash', command: { op: 'begin', source: { kind: 'release', hv: 99, fb: x.fb, file: x.file }, hex: x.hex, sha256: x.sha256, settingsBackup: 'saved', baseline: {}, recovery: false } });
  await r.until(() => r.backupsPost() !== undefined || r.host.flash.view?.phase === 'failed');
  if (r.backupsPost()) await r.call({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256: (r.backupsPost() as FlashBackupsPost).backups.sha256 } });
  await r.until(() => r.host.flash.view?.phase === 'failed');
  expect(lost).toBe(true);
  expect((await r.marks.find(PORT))?.wrote).toBe(wrote);
}, 60_000);

// The wrote:true save is the last step before the first page: if it fails, nothing is written; a cancel that lands
// right after it is refused-or-late, and the view reads as written, as the mark does after a reload.
it.each(['save fails', 'cancel after the save'] as const)('the wrote:true mark: %s', async (what) => {
  const r = rig(); await r.connect();
  const put = r.marks.put;
  r.marks.put = async (m) => {
    if (m.wrote === true && what === 'save fails') throw new Error('storage failure');
    await put(m);
    if (m.wrote === true) r.host.flash.cancel();
  };
  const x = await sim('update');
  await r.call({ v: 3, kind: 'flash', command: { op: 'begin', source: { kind: 'release', hv: 99, fb: x.fb, file: x.file }, hex: x.hex, sha256: x.sha256, settingsBackup: 'saved', baseline: {}, recovery: false } });
  await r.until(() => r.backupsPost() !== undefined);
  await r.call({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256: (r.backupsPost() as FlashBackupsPost).backups.sha256 } });
  await r.until(() => r.host.flash.view?.phase === 'failed' || r.host.flash.view?.phase === 'done');
  if (what === 'save fails') {
    expect(r.host.flash.view).toMatchObject({ phase: 'failed', wrote: false });
    expect(r.board.xboot.pageWrites).toEqual([]);
    expect((await r.marks.find(PORT))?.wrote).toBe(false);
  } else {
    expect(r.host.flash.view?.wrote).toBe(true);
    expect((await r.marks.find(PORT))?.wrote ?? true).toBe(true);
  }
}, 60_000);

/** When the flash view first reached `phase`, in virtual ms (-1: never). */
function phaseTimes(r: Rig): Map<string, number> {
  const at = new Map<string, number>();
  r.host.flashListener = () => { const p = r.host.flash.view?.phase; if (p !== undefined && !at.has(p)) at.set(p, r.clock.now()); };
  return at;
}

// The first boot after an update can be slow (a new EEPROM layout loads its defaults): not a failure (owner, 449.01 → 450.06).
it('a first boot whose banner comes 18 s after the exit completes the update; nothing is sent before that banner', async () => {
  const r = rig({ board: { model: { bootMs: 18_000, eepromWriteMs: 0 } } }); await r.connect();
  await flash(r, 'update', {});
  expect(r.host.flash.view, r.host.flash.view?.message ?? '').toMatchObject({ phase: 'done', recoveryOffered: false });
  expect(await r.marks.find(PORT)).toBeNull();
  expect(r.host.session.snapshot.identity?.fb).toBe(450.02);
  const lines = await flashLines(r);
  const exit = lines.map((l) => l.dir === 'tx' && l.hex === '45').lastIndexOf(true);
  let text = '';
  const banner = lines.findIndex((l, i) => i > exit && l.dir === 'rx' && (text += Buffer.from(l.hex, 'hex').toString('latin1')).includes('"fb":'));
  expect(exit).toBeGreaterThan(0);
  expect(banner).toBeGreaterThan(exit);
  expect(lines.slice(exit + 1, banner).filter((l) => l.dir === 'tx')).toEqual([]);
}, 60_000);

it('no banner after the exit: Recovery, only once the whole 30 s wait ran out', async () => {
  const r = rig({ board: { model: { bootMs: 600_000, eepromWriteMs: 0 } } }); await r.connect();
  const at = phaseTimes(r);
  await flash(r, 'update', {});
  expect(r.host.flash.view).toMatchObject({ phase: 'failed', recoveryOffered: true });
  expect((at.get('failed') ?? 0) - (at.get('reconnecting') ?? 0)).toBeGreaterThanOrEqual(29_900);
  expect(await r.marks.find(PORT)).not.toBeNull();
  expect(r.host.session.snapshot.base).toBe('NOT_CONNECTED');
}, 60_000);

it('Start firmware on a board found in its bootloader: a banner 18 s after E connects', async () => {
  const r = rig({ board: { start: 'bootloader', model: { bootMs: 18_000, eepromWriteMs: 0 } } });
  await r.call({ v: 3, kind: 'open', port: PORT, boardId: null });
  expect(r.host.flash.view?.bootloader).toEqual({ startAllowed: true });
  expect(await r.call({ v: 3, kind: 'flash', command: { op: 'startFirmware' } })).toMatchObject({ ok: true });
  expect(await r.marks.find(PORT)).toBeNull();
}, 60_000);

it.each([ORIGIN, 'https://run.synthetos.com'])('the dedicated updater on %s cannot enable jobs or motion', origin => {
  expect(firmwareReleaseFor(origin)).toMatchObject({ flash: true, settings: true, jobs: false, motion: false });
});
