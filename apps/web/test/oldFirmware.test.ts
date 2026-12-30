import { sha256Hex } from '@synthetos/flasher';
import { simFirmwareImage, simHex } from '@synthetos/testkit';
import { settingsReadGroups, settingsSchemaFor } from '@synthetos/schema';
import { expect, it } from 'vitest';
import { backupBlocked, SettingsBackup } from '../src/live/backup.ts';
import { flashFixture, releaseList, rig } from './firmwareRig.ts';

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
  await r.readAll();
  expect(await r.host.flash.compare()).toMatchObject({ ok: true });
  const comparison = r.host.flash.postFlash?.comparison;
  expect(comparison?.compared).toContain('xvm');
  expect(comparison?.excluded).toContain('g54x');
  expect([...(comparison?.compared ?? []), ...(comparison?.excluded ?? [])].sort()).toEqual(Object.keys(file.tokens).sort());
  expect(r.host.flash.postFlash?.differences).toContainEqual(expect.objectContaining({ key: 'xvm', backup: 744 }));
});
