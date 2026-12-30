import { sha256Hex } from '@synthetos/flasher';
import { simFirmwareImage, simHex } from '@synthetos/testkit';
import { currentSettings } from '../src/machine-worker/settingGuard.ts';
import { planSettingsWrite, settingsReadGroups, settingsSchemaFor } from '@synthetos/schema';
import { expect, it } from 'vitest';
import { backupBlocked, SettingsBackup } from '../src/live/backup.ts';
import { type Rig, flashFixture, releaseList, rig } from './firmwareRig.ts';

it('takes a stock 440.20 v8 from Connect through a settings read and software boot into a verified update', async () => {
  const build = { fb: 440.20, fv: 0.97, hv: 8, layout: 44020 };
  // In-memory simulator only. No image or catalogue leaves this test.
  const target = { fb: 450.07, fv: 0.97, hv: 8, layout: 10004 };
  const hex = simHex(simFirmwareImage(target, 0x8800, 45007));
  const image = { hex, sha256: await sha256Hex(hex), size: hex.length, file: 'sim-450.07.hex', fb: target.fb, hv: 8 };
  const list = await releaseList(450.01);
  const release = { ...list.boards[0]!.releases[0]!, ...image, simulatorOnly: true };
  const releases = { ...list, boards: [{ hv: 8, minimumFb: 450.01, releases: [release] }] };
  const r = rig({ releases, board: { flash: simFirmwareImage(build, 0x8000, 44020), id: 'OLD-1',
    eeprom: { __build: 440.20, xvm: 744, uda0: 0x1a2b } } });
  await r.connect();
  const session = r.host.session;
  expect(session.snapshot.classification).toMatchObject({ dialectId: 'tinyg-440', mode: 'readOnly', upgradeOffer: true });
  expect(backupBlocked(session.snapshot)).toBeNull();
  const file = await readStock(r);
  // Real v8 query capture, 440.20. A radius axis, the G55 centre and PWM
  // settings must survive the read even when not eligible for automatic restore.
  expect(file.tokens).toMatchObject({ xjm: 20, xjh: 40, zsv: 400, avm: 230400, g55x: 75, g55y: 75, p1cpl: 0.125 });
  const partial = { ...file.tokens };
  delete partial['zsn'];
  const source = { kind: 'release', hv: image.hv, fb: image.fb, file: image.file };
  const blocked = await r.call({ v: 3, kind: 'flash', command: { op: 'begin', source,
    hex, sha256: image.sha256, settingsBackup: 'saved', baseline: partial, recovery: false } });
  expect(blocked).toMatchObject({ ok: false, message: expect.stringContaining('complete the backup') });
  expect(r.board.state).toBe('app');
  expect(r.board.xboot.pageWrites).toEqual([]);
  await flashFixture(r, image, file.tokens, 'release');
  expect(r.host.flash.view?.phase).toBe('done');
  expect(session.snapshot.identity?.fb).toBe(450.07);
  expect(session.snapshot.classification?.mode).toBe('full');
  await verifyRestore(r, file.tokens);
});

async function readStock(r: Rig) {
  const session = r.host.session;
  const groups = settingsReadGroups('tinyg-440').map(g => g.token);
  expect(groups).toContain('x');
  const backup = new SettingsBackup();
  backup.onSnapshot(session.snapshot);
  const unsubscribe = session.subscribe(s => backup.onSnapshot(s));
  let done = false;
  const pending = backup.run({
    read: tokens => r.host.handle({ v: 3, kind: 'read', tokens }),
    setTimeout: (fn, ms) => r.clock.setTimeout(fn, ms),
    clearTimeout: id => r.clock.clearTimeout(id as number),
    now: () => new Date(0),
    onProgress: () => {},
  }).finally(() => { done = true; });
  expect(await r.until(() => done)).toBe(true);
  unsubscribe();
  const file = await pending;
  expect(file.unanswered).toEqual([]);
  expect(Object.keys(file.groups).sort()).toEqual(groups.sort());
  const stored = [...settingsSchemaFor('tinyg-440').table.tokens.values()].filter(t => t.persist).map(t => t.token);
  expect(stored).toHaveLength(216);
  expect(stored.filter(key => !Object.hasOwn(file.tokens, key))).toEqual([]);
  expect(file.tokens['xvm']).toBe(744);
  expect(file.tokens['uda0']).toBe('0x1a2b');
  expect(file.units.unit).toBe(1);
  return file;
}

async function verifyRestore(r: Rig, tokens: Readonly<Record<string, number | string>>) {
  const session = r.host.session;
  await r.readAll();
  expect(await r.host.flash.compare()).toMatchObject({ ok: true });
  const comparison = r.host.flash.postFlash?.comparison;
  if (!comparison) throw new Error('Missing comparison after flash');
  expect(comparison.compared).toContain('xvm');
  expect(comparison.excluded).toContain('g54x');
  expect([...comparison.compared, ...comparison.excluded].sort()).toEqual(Object.keys(tokens).sort());
  expect(r.host.flash.postFlash?.differences).toContainEqual(expect.objectContaining({ key: 'xvm', backup: 744 }));
  const board = currentSettings(session.snapshot, 'tinyg-en');
  // 450.07 derives the same A rates as 440.20. No over-range rewrite.
  expect(board).toMatchObject({ avm: 230400, afr: 230400 });
  const proposed = r.host.flash.postFlash!.differences.map(d => ({ key: d.key, value: d.backup }));
  const plan = planSettingsWrite('tinyg-en', proposed, board);
  expect(plan.ok ? [] : plan.refused).toEqual([]);
  if (!plan.ok) return;
  expect(await r.call({ v: 3, kind: 'motion', command: { op: 'positionVerify' } })).toMatchObject({ ok: true });
  for (const { key, to } of plan.changes) {
    const s = session.snapshot;
    const guard = { boardId: 'OLD-1', epoch: s.epoch, fb: 450.07, fbs: null,
      writeId: s.settingWrite?.id ?? 0, expected: { [key]: board[key] } };
    expect(await r.call({ v: 3, kind: 'settingWrite', guard, key, value: to }), key).toMatchObject({ ok: true });
    expect(await r.until(() => session.snapshot.settingWrite?.phase === 'done', 30_000), key).toBe(true);
    expect(session.snapshot.settingWrite?.outcome, key).toBe('verified');
  }
  await r.readAll();
  expect(await r.host.flash.compare()).toMatchObject({ ok: true });
  expect(r.host.flash.postFlash?.differences).toEqual([]);
  expect(r.host.flash.postFlash?.phase).toBe('switchCheck');
}
