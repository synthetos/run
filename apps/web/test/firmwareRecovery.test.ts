import { versionCheckDue } from '../src/machine-worker/markedConnect.ts';
import { confirmFirmwareRestore } from '../src/update/restoreConfirmation.ts';
import { memoryDeviceSafety } from '../src/live/deviceSafety.ts';
import { previousSessionEnded } from '../src/live/liveMarker.ts';
import { openRequest } from '../src/live/openPort.ts';
import { describe, expect, it } from 'vitest';
import { firmwareReleaseFor } from '../src/machine-worker/firmwareRelease.ts';
import { extraApprovals, parseTrustedBuild } from '../src/machine-worker/approval.ts';
import type { FlashBackupsPost, MachineReply, SnapshotMessage } from '../src/machine-worker/rpc.ts';
import { PORT, ORIGIN, sim, releaseList, rig, type Rig, flash, flashLines, type WireLine } from './firmwareRig.ts';

async function beginUpdate(r: Rig): Promise<void> {
  const x = await sim('update');
  const begin = await r.call({ v: 3, kind: 'flash', command: { op: 'begin', source: { kind: 'release', hv: 99, fb: x.fb, file: x.file }, hex: x.hex, sha256: x.sha256, settingsBackup: 'saved', baseline: { st: 1 }, recovery: false } });
  expect(begin).toMatchObject({ ok: true });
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
  expect(await firmware.flash.compare()).toMatchObject({ ok: true });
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
  expect(await callHost(workspace, { v: 3, kind: 'motion', command: { op: 'positionVerify' } })).toMatchObject({ ok: false });
  // The update restarted the board and this page never saw its count: only homing or Set position ends the question.
  expect(workspace.session.snapshot.overlays).toContain('UNKNOWN');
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
    expect(r.host.flash.view?.cancelled).not.toBe(true);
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

it('a fresh tab recovering a bootloader checks approvals before classifying the newly installed build', async () => {
  const r = rig();
  await r.connect();
  await beginUpdate(r);
  await r.until(() => r.backupsPost() !== undefined);
  await r.call({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256: r.backupsPost()!.backups.sha256 } });
  await r.until(() => r.board.xboot.pageWrites.length >= 20);
  r.endpoint.disconnect('USB pulled');
  await r.until(() => r.host.flash.view?.phase === 'failed');
  r.endpoint.reconnect();
  r.board.powerCycle();

  const fresh = r.makeHost();
  let backup: string | undefined;
  await fresh.handle({ v: 3, kind: 'subscribe' }, { postMessage: (m: FlashBackupsPost | SnapshotMessage) => {
    if (m.kind === 'flashBackups') backup = m.backups.sha256;
  } });
  let reply: MachineReply | undefined;
  void fresh.handle({ v: 3, kind: 'open', port: PORT, boardId: null, previousSessionEnded: false }).then(v => { reply = v; });
  await r.until(() => reply !== undefined);
  expect(fresh.flash.view).toMatchObject({ recoveryOffered: true });
  expect(await fresh.handle({ v: 3, kind: 'flash', command: { op: 'recover' } })).toMatchObject({ ok: true });
  await r.until(() => backup !== undefined);
  expect(await fresh.handle({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256: backup } })).toMatchObject({ ok: true });
  await r.until(() => fresh.flash.view?.phase === 'done' || fresh.flash.view?.phase === 'failed');
  expect(fresh.flash.view?.message ?? fresh.flash.view?.phase).toBe('done');
  expect(fresh.session.snapshot.identity?.fb).toBe(450.02);
  expect(fresh.session.snapshot.classification?.mode).toBe('full');
});

it('a flash reset still requires the machine check without blaming an earlier session', async () => {
  const r = rig();
  await r.connect();
  await flash(r, 'update', {});
  expect(r.host.flash.view?.phase).toBe('done');
  expect(r.host.session.snapshot.overlays).toContain('UNKNOWN');
  expect(r.host.session.snapshot.notices.previousLiveSession).toBeUndefined();
  const updated = r.host.session.snapshot.epoch;
  expect(r.host.flash.view?.checkedEpoch).toBe(updated);
  // The finished view stays for the worker's life; the next connection is not the update's.
  expect(await r.call({ v: 3, kind: 'close' })).toMatchObject({ ok: true });
  await r.until(() => false, 1000);
  await r.connect();
  expect(r.host.session.snapshot.epoch).toBeGreaterThan(updated);
  expect(r.host.flash.view).toMatchObject({ phase: 'done', checkedEpoch: updated });
});

it('commits the restore obligation alongside the first-write mark before sending a page', async () => {
  const r = rig();
  await r.connect();
  const sourceFb = r.host.session.snapshot.identity!.fb;
  const put = r.marks.put.bind(r.marks);
  let saved: unknown;
  r.marks.put = async (m, pending) => {
    expect(r.board.xboot.pageWrites).toHaveLength(0);
    if (m.wrote) saved = pending;
    else expect(pending).toBeUndefined();
    await put(m);
  };
  const x = await sim('update');
  const backupAt = '2026-12-30T08:00:00Z';
  expect(await r.call({ v: 3, kind: 'flash', command: { op: 'begin', source: { kind: 'release', hv: 99, fb: x.fb, file: x.file },
    hex: x.hex, sha256: x.sha256, settingsBackup: 'saved', baseline: { zsn: 1 }, backupAt, backupUnit: 1, recovery: false } })).toMatchObject({ ok: true });
  await r.until(() => r.backupsPost() !== undefined);
  expect(saved).toBeUndefined();
  await r.call({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256: r.backupsPost()!.backups.sha256 } });
  await r.until(() => r.board.xboot.pageWrites.length > 0);
  expect(saved).toMatchObject({ sourceFb, at: backupAt, unit: 1, baseline: { zsn: 1 }, sha256: x.sha256 });
});

it('a cut after the application page zero write but before its verification keeps the unfinished receipt', async () => {
  const r = rig();
  await r.connect();
  await beginUpdate(r);
  await r.until(() => r.backupsPost() !== undefined);
  const { boardId, sha256 } = r.backupsPost()!.backups;
  if (!boardId) throw new Error('Missing fixture board id');
  await r.call({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256 } });
  const writes = r.board.xboot.pageWrites;
  expect(await r.until(() => writes.length > 1 && writes.at(-1) === 0)).toBe(true);
  r.endpoint.disconnect('USB pulled');
  expect(await r.until(() => r.host.flash.view?.phase === 'failed')).toBe(true);
  expect(await r.marks.unfinished?.(boardId)).toBe(true);
}, 60_000);

it('verified write interrupted during identification checks the same board on the next Connect', async () => {
  const r = rig();
  await r.connect();
  await beginUpdate(r);
  expect(await r.until(() => r.backupsPost() !== undefined)).toBe(true);
  const { sha256 } = r.backupsPost()!.backups;
  await r.call({ v: 3, kind: 'flash', command: { op: 'backupsSaved', sha256 } });
  expect(await r.until(() => r.host.flash.view?.phase === 'reconnecting' &&
    r.host.session.snapshot.base === 'IDENTIFYING')).toBe(true);
  r.endpoint.disconnect('USB pulled');
  expect(await r.until(() => r.host.flash.view?.phase === 'done')).toBe(true);
  expect(r.host.flash.view?.versionCheck).toBeNull();
  const pending = r.host.flash.view;
  expect(r.host.flash.view?.message).toBe('Run lost the board while reconnecting.');
  expect(await r.call({ v: 3, kind: 'intent', intent: 'acknowledgeLost' })).toMatchObject({ ok: true });
  await r.until(() => r.host.session.snapshot.base === 'NOT_CONNECTED');
  r.endpoint.reconnect();
  await r.connect();
  expect(r.host.flash.view?.versionCheck).toEqual({ expected: 450.02, reported: 450.02, ok: true });
  expect(r.host.flash.view?.message).toBeNull();
  expect(r.host.flash.view?.checkedEpoch).toBe(r.host.session.snapshot.epoch);
  const s = r.host.session.snapshot;
  if (!s.identity) throw new Error("Expected a board");
  expect(versionCheckDue(pending, { ...s, identity: { ...s.identity, id: "other" } })).toBeNull();
}, 60_000);

it.each(['banner', 'timeout', 'saving', 'posted'] as const)('cancel in xboot waits passively for the same board: %s', async mode => {
  const r = rig({ board: { xboot: { windowMs: mode === 'timeout' ? 30_000 : 4800 } } });
  await r.connect();
  await beginUpdate(r);
  const service = r.host.flash;
  expect(await r.until(() => mode === 'posted' ? !!r.backupsPost() : service.view?.phase === (mode === 'saving' ? 'saving' : 'backup'))).toBe(true);
  expect(service.cancel()).toEqual({ ok: true });
  expect(await r.until(() => service.view?.restarting === true, 30_000)).toBe(true);
  const writes = async () => (await flashLines(r)).filter(line => line.dir === 'tx');
  const before = await writes();
  expect(await r.marks.find(PORT)).not.toBeNull();
  expect(await r.until(() => service.view?.restarting === false, 16_000)).toBe(true);
  expect(await writes()).toEqual(before);
  expect(r.board.xboot.pageWrites).toEqual([]);
  expect(service.view).toMatchObject({ phase: 'failed', cancelled: true, wrote: false, marked: mode === 'timeout' });
  expect((await r.marks.find(PORT)) === null).toBe(mode !== 'timeout');
  if (mode === 'timeout') {
    expect(service.view?.recoveryOffered).toBe(true);
    expect(service.view?.message).toContain('The board may still be in its bootloader.');
  } else expect(service.view).toMatchObject({ message: null, recoveryOffered: false });
}, 30_000);

it('a failed backup save without Cancel is a failure, never a cancellation', async () => {
  const r = rig({});
  await r.connect();
  await beginUpdate(r);
  expect(await r.until(() => !!r.backupsPost())).toBe(true);
  const wrong = r.backupsPost()!.backups.sha256 === '0'.repeat(64) ? '1' : '0';
  expect(r.host.flash.backupsSaved(wrong.repeat(64)).ok).toBe(false);
  expect(await r.until(() => r.host.flash.view?.phase === 'failed')).toBe(true);
  const result = r.host.flash.view;
  expect(result?.cancelled).not.toBe(true);
  expect(result?.message).toContain('The backups could not be saved');
  expect(result?.message).not.toContain('Update cancelled');
  expect(r.board.xboot.pageWrites).toEqual([]);
}, 30_000);
