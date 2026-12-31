import { BENCH_ORIGIN, COMMITTED_MANIFEST } from './machineWorkerFixtures.ts';
import { releaseFor } from '../src/machine-worker/motionFlag.ts';
import { expect, it, vi } from 'vitest';
import { simHex, simImage } from '@synthetos/testkit';
import { sha256Hex } from '@synthetos/flasher';
import { markedBoard, OPEN, PORT } from './markedBoard.ts';

it('keeps quarantine on cancellation after marking and clears it on a guarded Connect alone', async () => {
  const r = await markedBoard({ freshFlash: true, markedId: null });
  const { flash, session } = r.host;
  await r.succeeds(OPEN);
  expect(await r.until(() => session.snapshot.base.startsWith('IDLE_') || session.snapshot.base === 'CONNECTED_UNKNOWN')).toBe(true);
  const put = r.marks.put;
  vi.spyOn(r.marks, 'put').mockImplementationOnce(async mark => {
    await put(mark);
    expect(flash.cancel().ok).toBe(true);
  });
  const hex = simHex(simImage('update'));
  const begin = { source: { kind: 'custom', name: 'board.hex', confirmed: true }, hex, sha256: await sha256Hex(hex), settingsBackup: 'unreadable', baseline: null, recovery: false } as const;
  expect(await flash.begin({ ...begin, sha256: '0'.repeat(64) })).toMatchObject({ ok: false });
  expect(await r.marks.find(PORT)).toBeNull();
  const accepted = await flash.begin(begin);
  expect(accepted, JSON.stringify(accepted)).toEqual({ ok: true });
  expect(await r.until(() => flash.view?.phase === 'failed')).toBe(true);
  expect(flash.view).toMatchObject({ cancelled: true, restarting: false, marked: true, recoveryOffered: false, message: null });
  expect(await r.marks.find(PORT)).not.toBeNull();
  expect(session.snapshot.base).toBe('NOT_CONNECTED');
  expect(session.snapshot.notices.bootloaderEntered).toBeUndefined();
  await r.succeeds(OPEN);
  expect(await r.until(() => session.snapshot.identity?.id !== undefined)).toBe(true);
  await r.until(() => flash.view?.marked !== true);
  expect(await r.marks.find(PORT)).toBeNull();
});

it('locks work before the mark commits, including a setting that would still be in the idle gate', async () => {
  const r = await markedBoard({ freshFlash: true, markedId: null, release: releaseFor(BENCH_ORIGIN), approval: { origin: BENCH_ORIGIN, file: COMMITTED_MANIFEST } });
  const { flash, session } = r.host;
  await r.succeeds(OPEN);
  expect(await r.until(() => session.snapshot.base.startsWith('IDLE_') || session.snapshot.base === 'CONNECTED_UNKNOWN')).toBe(true);
  const { epoch, identity } = session.snapshot;
  const put = r.marks.put;
  let resume!: () => void;
  const paused = new Promise<void>(resolve => { resume = resolve; });
  const committing = vi.spyOn(r.marks, 'put').mockImplementationOnce(async mark => {
    await paused;
    await put(mark);
  });
  const hex = simHex(simImage('update'));
  expect(await flash.begin({ source: { kind: 'custom', name: 'board.hex', confirmed: true }, hex, sha256: await sha256Hex(hex), settingsBackup: 'unreadable', baseline: null, recovery: false })).toEqual({ ok: true });
  expect(committing).toHaveBeenCalledOnce();
  const guard = { boardId: identity!.id, epoch, fb: identity!.fb, fbs: identity!.fbs ?? null, writeId: 0, expected: { xvm: 800 } };
  const sent = session.snapshot.sent;
  for (const request of [
    { kind: 'settingWrite', key: 'xvm', value: 1234, guard },
    { kind: 'motion', command: { op: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 50 } },
    { kind: 'job', command: { op: 'load', name: 'job.nc', text: 'G21\nM30', c22: false } },
  ]) {
    expect(await r.host.handle({ v: 3, ...request })).toMatchObject({ ok: false, message: 'A firmware update is in progress.' });
  }
  expect(session.snapshot).toMatchObject({ epoch, sent, settingWrite: null });
  expect(flash.cancel().ok).toBe(true);
  resume();
  expect(await r.until(() => flash.view?.phase === 'failed')).toBe(true);
  expect(await r.marks.find(PORT)).not.toBeNull();
});

it('refuses direct begin during settings verification even with an idle base', async () => {
  const r = await markedBoard({ freshFlash: true, markedId: null, release: releaseFor(BENCH_ORIGIN), approval: { origin: BENCH_ORIGIN, file: COMMITTED_MANIFEST } });
  const { session } = r.host;
  await r.succeeds(OPEN);
  expect(await r.until(() => session.snapshot.base.startsWith('IDLE_') || session.snapshot.base === 'CONNECTED_UNKNOWN')).toBe(true);
  const hex = simHex(simImage('update'));
  const command = { op: 'begin', source: { kind: 'custom', name: 'board.hex', confirmed: true }, hex,
    sha256: await sha256Hex(hex), settingsBackup: 'unreadable', baseline: null, recovery: false };
  expect(session.writeSetting('xvm', 1234)).toEqual({ allowed: true });
  const { epoch, base, sent } = session.snapshot;
  const before = r.writes();
  expect(session.snapshot.settingWrite?.phase).toBe('gate');
  expect(await r.host.handle({ v: 3, kind: 'flash', command })).toMatchObject({
    ok: false, message: 'Something else is in progress: a move, a job or a settings write.',
  });
  expect(session.snapshot).toMatchObject({ epoch, base, sent });
  expect(await r.marks.find(PORT)).toBeNull();
  expect(r.writes()).toEqual(before);
});
