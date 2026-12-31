/** The unfinished-write receipt through a whole update, and the images the worker never writes because of it. */
import { expect, it } from 'vitest';
import { INCOMPLETE_IMAGE, X192A3, bootloaderJump, parseIntelHex, sha256Hex, toIntelHex } from '@synthetos/flasher';
import { PORT, flash, rig, sim, type Rig } from './firmwareRig.ts';

const BOARD = 'SIM-EN-0001';

/** An image as read back from a board whose update stopped after the first page: Run's jump, then the application. */
async function stubImage() {
  const parsed = parseIntelHex((await sim('update')).hex, X192A3);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const bytes = parsed.image.bytes.slice();
  bytes.fill(0xff, 0, X192A3.pageBytes);
  bytes.set(bootloaderJump(X192A3));
  const hex = toIntelHex(bytes, X192A3);
  return { hex, sha256: await sha256Hex(hex) };
}

/** An earlier update wrote pages and never verified; its bootloader mark is gone (the board's banner cleared it). */
async function leaveReceipt(r: Rig): Promise<void> {
  const earlier = { nonce: 'earlier', port: PORT, boardId: BOARD, recovery: null, wrote: true };
  await r.marks.put(earlier, undefined, true);
  await r.marks.clear(earlier);
  expect(await r.marks.find(PORT)).toBeNull();
}

it('marks the next copy interrupted from the receipt alone, and a verified write clears the receipt', async () => {
  const r = rig();
  await leaveReceipt(r);
  await r.connect();
  await flash(r, 'update', {});
  expect(r.backupsPost()?.backups.interrupted).toBe(true);
  expect(r.host.flash.view?.phase).toBe('done');
  expect(await r.marks.unfinished?.(BOARD)).toBe(false);
}, 60_000);

it('does not mark the copy taken before a first update', async () => {
  const r = rig();
  await r.connect();
  await flash(r, 'update', {});
  expect(r.backupsPost()?.backups.interrupted).toBeUndefined();
}, 60_000);

it('a verified update still completes, with its settings check, when the receipt cannot be cleared', async () => {
  const r = rig();
  await r.connect();
  r.marks.verified = () => Promise.reject(new Error('storage failure'));
  await flash(r, 'update', { st: 1 });
  expect(r.host.flash.view, r.host.flash.view?.message ?? '').toMatchObject({ phase: 'done', recoveryOffered: false });
  expect(r.host.flash.postFlash).not.toBeNull();
  expect(r.host.flash.installed(BOARD)?.sha256).toBe((await sim('update')).sha256);
  expect(await r.marks.unfinished?.(BOARD)).toBe(true);
}, 60_000);

it.each([
  ['a backup', { kind: 'backup', boardId: BOARD, fb: null }],
  ['a custom file', { kind: 'custom', name: 'copy.hex', confirmed: true }],
])('the worker refuses an unfinished image given as %s before anything is sent', async (_name, source) => {
  const r = rig();
  await r.connect();
  const image = await stubImage();
  const command = { op: 'begin', source, ...image, settingsBackup: 'saved', baseline: {}, recovery: false };
  expect(await r.call({ v: 3, kind: 'flash', command })).toMatchObject({ ok: false, message: INCOMPLETE_IMAGE });
  expect(r.host.flash.view).toBeNull();
  expect(r.board.state).toBe('app');
  expect(r.board.xboot.pageWrites).toEqual([]);
}, 60_000);
