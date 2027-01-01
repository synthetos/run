import { currentSettings } from '../src/machine-worker/settingGuard.ts';
import commandModeFixture from '../../../packages/testkit/fixtures/xboot-command-mode.json';
import { describe, expect, it } from 'vitest';
import { SIM_IMAGES } from '@synthetos/testkit';
import type { FlashBackupsPost, MachineReply, SnapshotMessage } from '../src/machine-worker/rpc.ts';
import { PORT, sim, releaseList, rig, type Rig, flash, flashLines } from './firmwareRig.ts';

function guard(r: Rig, key: string) {
  const s = r.host.session.snapshot;
  const value = currentSettings(s, 'tinyg-en')[key];
  return { boardId: s.identity?.id ?? '', epoch: s.epoch, fb: s.identity?.fb ?? 0, fbs: s.identity?.fbs ?? null,
    writeId: s.settingWrite?.id ?? 0, expected: { [key]: Number(value ?? 0) } };
}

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
function expectRestoreRequired(r: Rig): void {
  const post = r.host.flash.postFlash;
  expect(post?.phase).toBe('restoreRequired');
  expect(post?.differences.map((d) => d.key).sort()).toEqual(['st', 'zsn']);
  expect(post?.restoreNotes).toEqual(['Not on 450.05: spindle and coolant pause on hold was removed', 'Work offsets were not compared.']);
  expect(post?.switchesChanged).toBe(true);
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
});

describe('Firmware update: EEPROM layout changes', () => {
  it('updates across an EEPROM layout change, then locks jobs, jog and writes until the restore and the switch check', async () => {
    const r = rig();
    await r.connect();
    expect(r.host.session.snapshot.identity?.fb).toBe(450.01);
    await r.readAll();
    // A second flash while one runs is refused; so are Connect and Disconnect.
    await flash(r, 'newLayout', { st: 1, zsn: 1, spph: 1, spde: 10, coph: 1, g54x: 1 });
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
    expectRestoreRequired(r);
    expect(await r.call({ v: 3, kind: 'settingWrite', guard: guard(r, 'xvm'), key: 'xvm', value: 1234 })).toMatchObject({ ok: false, code: 'denied' });
    expect(await r.call({ v: 3, kind: 'settingWrite', guard: guard(r, 'st'), key: 'st', value: 0 })).toMatchObject({ ok: false, code: 'denied' });
    // The restore: only the backup's values.
    // The board reset: nothing says its position is right. "I've checked the machine" opens the settings only.
    expect(await r.call({ v: 3, kind: 'motion', command: { op: 'positionVerify' } })).toMatchObject({ ok: false });
    expect(await r.call({ v: 3, kind: 'flash', command: { op: 'restorePositionVerify' } })).toMatchObject({ ok: true });
    expect(r.host.session.snapshot).toMatchObject({ base: 'CONNECTED_UNKNOWN', overlays: [] });
    for (const [key, value] of [['st', 1], ['zsn', 1]] as const) {
      const w = await r.call({ v: 3, kind: 'settingWrite', guard: guard(r, key), key, value });
      expect(w, key).toMatchObject({ ok: true });
      await r.until(() => r.host.session.snapshot.settingWrite?.phase === 'done', 30_000);
      expect(r.host.session.snapshot.settingWrite?.outcome, key).toBe('verified');
    }
    await r.readAll();
    await r.call({ v: 3, kind: 'flash', command: { op: 'compare' } });
    expect(r.host.flash.postFlash?.phase).toBe('switchCheck');
    expect(r.host.flash.postFlash?.restoreNotes).toContain('2 of 6 settings compared. No differences found.');
    expect(r.host.flash.postFlash?.restoreNotes).toContain('Work offsets were not compared.');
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
    // Now the position is asked about, and it cannot be answered with "It hasn't moved".
    expect(r.host.session.snapshot).toMatchObject({ overlays: ['UNKNOWN'], positionCount: { trusted: false } });
    expect(await r.call({ v: 3, kind: 'motion', command: { op: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } })).toMatchObject({ ok: false });
    expect(await r.call({ v: 3, kind: 'motion', command: { op: 'positionVerify' } })).toMatchObject({ ok: false });
    expect(await r.call({ v: 3, kind: 'motion', command: { op: 'setPosition', axes: ['x', 'y', 'z'] } })).toMatchObject({ ok: true });
    await r.until(() => r.host.session.snapshot.overlays.length === 0, 10_000);
    expect(r.host.session.snapshot.base).toBe('IDLE_UNHOMED');
    const snap = r.posted.filter((m): m is SnapshotMessage => m.kind === 'snapshot').at(-1);
    expect(snap?.flasher).toBe(true);
    expect(snap?.simulated).toBe(true);
  }, 120_000);
});

describe('Firmware update: gate checks', () => {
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
    expect(await r.call({ v: 3, kind: 'settingWrite', guard: guard(r, 'xvm'), key: 'xvm', value: 1000 })).toMatchObject({ ok: false });
    expect(await r.call({ v: 3, kind: 'job', command: { op: 'load', name: 'a.nc', text: 'G0 X1\n', c22: false } })).toMatchObject({ ok: false });
    expect(await r.call({ v: 3, kind: 'read', tokens: ['xvm'] })).toMatchObject({ ok: true });
    await r.readAll();
    // An update clears it.
    await flash(r, 'update', { st: 1 });
    expect(r.host.session.snapshot.identity?.fb).toBe(450.02);
    const after = r.posted.filter((m): m is SnapshotMessage => m.kind === 'snapshot').at(-1);
    expect(after?.oldFirmware).toBeNull();
  }, 120_000);
});

describe('Firmware update: recovery', () => {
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
});

describe('Firmware update: custom builds', () => {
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

it('backup cancellation stops between replies without reading the remaining flash or committing a page', async () => {
  const r = rig();
  await r.connect();
  const x = await sim('update');
  expect(await r.call({ v: 3, kind: 'flash', command: { op: 'begin', source: { kind: 'release', hv: 99, fb: x.fb, file: x.file },
    hex: x.hex, sha256: x.sha256, settingsBackup: 'saved', baseline: { st: 1 }, recovery: false } })).toMatchObject({ ok: true });
  expect(await r.until(() => r.host.flash.view?.phase === 'backup' && r.host.flash.view.done > 8192)).toBe(true);
  const address = r.board.xboot.address;
  expect(r.host.flash.cancel()).toEqual({ ok: true });
  expect(r.host.flash.view).toMatchObject({ cancelling: true, wrote: false });
  expect(await r.until(() => r.host.flash.view?.phase === 'failed')).toBe(true);
  expect(r.host.flash.view).toMatchObject({ cancelled: true, cancelling: false, restarting: true, wrote: false });
  expect(r.board.xboot.address).toBeLessThanOrEqual(address + 512);
  expect(r.board.xboot.pageWrites).toEqual([]);
  expect(r.backupsPost()).toBeUndefined();
  expect((await r.marks.find(PORT))?.wrote).toBe(false);
  expect(await r.until(() => r.host.flash.view?.restarting === false, 16_000)).toBe(true);
  expect(await r.marks.find(PORT)).toBeNull();
  expect(r.board.xboot.pageWrites).toEqual([]);
});
