import { expect, it, vi } from 'vitest';
import { PostFlashLock } from '../src/machine-worker/postFlashLock.ts';
import { PostFlashProgress, type Progress } from '../src/machine-worker/postFlashProgress.ts';
import { snap } from './runMotionHarness.ts';
import { flash, rig, type Rig } from './firmwareRig.ts';
import { currentSettings } from '../src/machine-worker/settingGuard.ts';

function write(r: Rig, key: string, value: number, notFitted = false) {
  const s = r.host.session.snapshot;
  const from = currentSettings(s, 'tinyg-en')[key];
  const guard = { epoch: s.epoch, boardId: s.identity?.id, fb: s.identity?.fb, fbs: s.identity?.fbs ?? null,
    expected: { [key]: from }, writeId: s.settingWrite?.id ?? 0, ...(notFitted ? { notFitted: true } : {}) };
  return r.call({ v: 3, kind: 'settingWrite', key, value, guard });
}

async function restore(r: Rig) {
  await r.connect();
  await r.readAll();
  await flash(r, 'update', { zsn: 1, ysx: 2 });
  expect(r.host.session.snapshot.identity?.fb).toBe(450.02);
  await r.readAll();
  const compare = () => r.call({ v: 3, kind: 'flash', command: { op: 'compare' } });
  expect(await compare()).toMatchObject({ ok: true });
  expect(await r.call({ v: 3, kind: 'flash', command: { op: 'restorePositionVerify' } })).toMatchObject({ ok: true });
  for (const d of r.host.flash.postFlash?.differences ?? []) {
    const reply = await write(r, d.key, d.backup); expect(reply, JSON.stringify([d,reply])).toMatchObject({ ok: true });
    await r.until(() => r.host.session.snapshot.settingWrite?.phase === 'done');
    expect(r.host.session.snapshot.settingWrite?.outcome).toBe('verified');
  }
  await r.readAll();
  expect(await compare()).toMatchObject({ ok: true });
  expect(r.host.flash.postFlash?.phase).toBe('switchCheck');
}

it('450.x restore permits only an explicit, open, homing-only disable and still requires the remaining input', async () => {
  const r = rig();
  await restore(r);
  expect(await write(r, 'zsn', 0)).toMatchObject({ ok: false });
  expect(await write(r, 'ysx', 0, true)).toMatchObject({ ok: false });
  // The pre-disable input observation must not count after the mode changes.
  await r.call({ v: 3, kind: 'read', tokens: ['in'] });
  await r.until(() => false, 300);
  expect(r.host.flash.postFlash?.inputs.find(i => i.input === 4)?.seenOpen).toBe(true);
  r.board.setInput(5, true);
  expect(await write(r, 'zsn', 0, true)).toMatchObject({ ok: false });
  r.board.setInput(5, false);
  expect(await write(r, 'zsn', 0, true)).toMatchObject({ ok: true });
  await r.until(() => r.host.flash.postFlash?.inputs.length === 1, 6000);
  expect(r.host.session.snapshot.settingWrite?.outcome).toBe('verified');
  expect(r.host.flash.postFlash?.inputs.map(i => i.input)).toEqual([4]);
  expect(r.host.flash.postFlash?.inputs[0]).toMatchObject({ seenOpen: false, seenClosed: false });
  expect(await r.call({ v: 3, kind: 'flash', command: { op: 'switchCheckDone' } })).toMatchObject({ ok: false });
}, 60_000);

async function resumedCheck() {
  const values = Object.fromEntries(['x', 'y', 'z', 'a'].map(axis =>
    [axis, { status: 0, at: 1, value: { sn: axis === 'z' ? 1 : 0, sx: 0 } }]));
  const session = { snapshot: snap({ values }) };
  const lock = new PostFlashLock({ session: session as Rig['host']['session'], source: { kind: 'fake', request: async () => null }, onChange: () => {} });
  let saved: Progress | null = { fb: 450.01, verified: true, restoreNeeded: true, switchesChanged: true, exceptions: { zsn: 'pending' } };
  const update = vi.spyOn(PostFlashProgress.prototype, 'update').mockImplementation(async change => { saved = change(saved ?? undefined); });
  try {
    lock.restoreLock('SIM-EN-0001', { zsn: 1 });
    expect(await lock.compare()).toEqual({ ok: true });
    expect(lock.view?.phase).toBe('switchCheck');
    return { lock, session, saved };
  } finally { update.mockRestore(); }
}

it('drops a pending disable on reload when the board still reports homing mode 1', async () => {
  const { lock, saved } = await resumedCheck();
  expect(saved?.exceptions).toEqual({});
  expect(lock.view?.inputs).toMatchObject([{ input: 5, disableKey: 'zsn' }]);
  expect(lock.lockReason('motion')).not.toBeNull();
});

it('refuses Done in ALARM even with both observations', async () => {
  const { lock, session } = await resumedCheck();
  for (const value of [0, 1]) lock.observe({ ...session.snapshot, values: { in: { status: 0, at: value + 2, value: { '5': value } } } });
  expect(lock.view?.inputs).toMatchObject([{ seenOpen: true, seenClosed: true }]);
  session.snapshot = { ...session.snapshot, base: 'ALARM' };
  expect(await lock.switchCheckDone()).toMatchObject({ ok: false });
  expect(lock.view?.phase).toBe('switchCheck');
});

it('resets the input checklist when the same board connects in a new epoch', async () => {
  const { lock, session } = await resumedCheck();
  expect(lock.view?.inputs).toHaveLength(1);
  lock.observe({ ...session.snapshot, epoch: session.snapshot.epoch + 1 });
  expect(lock.view).toMatchObject({ phase: 'awaitingRead', inputs: [] });
});
