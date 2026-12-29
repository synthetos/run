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
  expect(await r.marks.find(PORT)).not.toBeNull();
  expect(session.snapshot.base).toBe('NOT_CONNECTED');
  expect(session.snapshot.notices.bootloaderEntered).toBeUndefined();
  await r.succeeds(OPEN);
  expect(await r.until(() => session.snapshot.identity?.id !== undefined)).toBe(true);
  await r.until(() => flash.view?.marked !== true);
  expect(await r.marks.find(PORT)).toBeNull();
});
