import { expect, it } from 'vitest';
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
  expect(await r.call({ v: 3, kind: 'motion', command: { op: 'positionVerify' } })).toMatchObject({ ok: true });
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
