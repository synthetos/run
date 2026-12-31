import { expect, it, vi } from 'vitest';
import { FirmwareWorkerHost } from '../src/machine-worker/firmwareHost.ts';
import { firmwareReleaseFor } from '../src/machine-worker/firmwareRelease.ts';
import { MAX_HEX_TEXT, type FlashBegin } from '../src/machine-worker/flashService.ts';
import { BOARD, OPEN, markedBoard } from './markedBoard.ts';

const begin: FlashBegin = {
  source: { kind: 'release', hv: 8, fb: 450.06, file: 'signed.hex' },
  hex: 'image', sha256: '', settingsBackup: 'unreadable', baseline: null, recovery: false,
};

it('checks source permission, size and board selection in order before touching the port', async () => {
  const request = vi.fn(async () => null);
  const { flash } = new FirmwareWorkerHost({ kind: 'none', request }, undefined, undefined, null, firmwareReleaseFor('https://run.synthetos.com'));
  const unsigned = { kind: 'custom', name: 'image', confirmed: true } as const;
  expect(await flash.begin({ ...begin, hex: '', source: unsigned })).toEqual({ ok: false, message: 'This page installs only releases from the signed firmware list.' });
  expect(await flash.begin({ ...begin, hex: 'a'.repeat(MAX_HEX_TEXT + 1) })).toEqual({ ok: false, message: 'The image is empty or too large.' });
  expect(await flash.begin(begin)).toEqual({ ok: false, message: 'Connect the board first.' });
  expect(await flash.begin({ ...begin, recovery: true })).toEqual({ ok: false, message: 'Recovery needs the port this page used for the board: connect to it first.' });
  expect(request).not.toHaveBeenCalled();
  expect(flash.busy).toBe(false);
  expect(flash.view).toBeNull();
  expect(flash.flashTranscript()).toBeNull();
});

it('keeps a remembered post-flash lock private and scoped to the identified board', async () => {
  const r = await markedBoard({ markedId: BOARD });
  const flash = r.host.flash;
  flash.restoreLock(BOARD, { xvm: 20 });
  flash.restoreLock(BOARD, { xvm: 30, st: 1 });
  expect(flash.postFlash).toEqual({ boardId: BOARD, baselineKeys: 1, phase: 'awaitingRead', differences: [], switchesChanged: false, inputs: [] });
  expect(await flash.compare()).toEqual({ ok: false, message: 'This is not the board that was updated.' });
  expect(flash.lockReason('motion')).toBeNull();
  await r.succeeds(OPEN);
  expect(await r.until(() => r.host.session.snapshot.identity?.id === BOARD)).toBe(true);
  expect(await flash.dismiss()).toEqual({ ok: true });
  expect(flash.lockReason('job')).toBe('Run is reading the settings after the update.');
  expect(flash.lockReason('setting', { key: 'xvm', value: 20 })).toBe('Run is reading the settings after the update.');
  expect(await flash.switchCheckDone()).toEqual({ ok: false, message: 'There is no switch check to finish.' });
});

it('settles a disconnect during the marked banner wait before releasing busy', async () => {
  const r = await markedBoard({ markedId: BOARD, frozen: true });
  const flash = r.host.flash;
  const pending = r.host.handle(OPEN);
  expect(await r.until(() => flash.view?.bannerWait != null)).toBe(true);
  expect(flash.busy).toBe(true);
  expect(flash.lockReason('motion')).toBe('A firmware update is in progress.');
  expect(await flash.dismiss()).toEqual({ ok: false, message: 'The update is still running.' });
  let settled = false;
  const ended = flash.freeForDisconnect().then(value => { settled = true; return [value, flash.busy]; });
  expect(await r.until(() => settled)).toBe(true);
  expect(await ended).toEqual(['stopped', false]);
  expect(await pending).toMatchObject({ ok: false, message: 'Connect was cancelled. The board keeps its mark.' });
  expect(await flash.freeForDisconnect()).toBe('free');
  expect(flash.cancel()).toEqual({ ok: false, message: 'Nothing to cancel.' });
});

it('holds the bootloader view until the retained port finishes closing', async () => {
  const r = await markedBoard({ markedId: BOARD });
  const flash = r.host.flash;
  let release!: () => void;
  const closed = new Promise<boolean>(resolve => { release = () => resolve(true); });
  vi.spyOn(flash, 'closeBootloader').mockReturnValue(closed);
  let finished = false;
  const dismiss = Promise.resolve(flash.dismiss()).then(reply => { finished = true; return reply; });
  await Promise.resolve();
  expect(finished).toBe(false);
  release();
  expect(await dismiss).toEqual({ ok: true });
});

it('shows unplug advice immediately when the bootloader port misses its close deadline', async () => {
  const r = await markedBoard({ markedId: BOARD, board: { start: 'bootloader' } });
  await r.call(OPEN);
  const flash = r.host.flash;
  expect(flash.view?.bootloader).toBeDefined();
  vi.spyOn(flash, 'closeBootloader').mockResolvedValue(false);
  await flash.dismiss();
  expect(flash.view?.message).toContain('Unplug the board’s USB cable');
  expect(flash.view?.bootloader).toBeUndefined();
  expect(flash.busy).toBe(false);
});

it.each(['OTHER', 'stuck'] as const)('keeps the cancellation mark on a foreign banner or a stuck close: %s', async mode => {
  const { cancelledUpdate } = await import('../src/machine-worker/cancelledUpdate.ts');
  let clears = 0;
  const state = { set: () => undefined, deps: { marks: { clear: async () => { clears++; } } } };
  const link = { armFirmwareBanner: () => undefined, firmwareBanner: { id: mode === 'stuck' ? 'BOARD' : mode },
    waitForFirmwareBanner: async () => true, close: async () => mode !== 'stuck' };
  const args = [state, link, { boardId: 'BOARD' }] as unknown as Parameters<typeof cancelledUpdate>;
  const patch = await cancelledUpdate(...args);
  expect(clears).toBe(0);
  expect(patch).toMatchObject({ marked: true, restarting: false });
  if (mode === 'stuck') expect(patch.message).toContain('USB port stopped answering');
});
