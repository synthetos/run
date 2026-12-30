import { simFirmwareImage } from '@synthetos/testkit';
import { settingsReadGroups } from '@synthetos/schema';
import { expect, it } from 'vitest';
import { backupBlocked, SettingsBackup } from '../src/live/backup.ts';
import { flash, rig } from './firmwareRig.ts';

it('takes a stock 440.20 v8 from Connect through a settings read and software boot into a verified update', async () => {
  const build = { fb: 440.20, fv: 0.97, hv: 8, layout: 44020 };
  const r = rig({ board: { flash: simFirmwareImage(build, 0x8000, 44020), id: 'OLD-1',
    eeprom: { __build: 440.20, xvm: 744 } } });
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
  expect(file.tokens['xvm']).toBe(744);
  expect(file.units.unit).toBe(1);
  await flash(r, 'update', file.tokens, 'custom');
  expect(r.host.flash.view?.phase).toBe('done');
  expect(session.snapshot.identity?.fb).toBe(450.02);
  await r.readAll();
  expect(await r.host.flash.compare()).toMatchObject({ ok: true });
  const comparison = r.host.flash.postFlash?.comparison;
  expect(comparison?.compared).toContain('xvm');
  expect(comparison?.excluded).toContain('g54x');
  expect([...(comparison?.compared ?? []), ...(comparison?.excluded ?? [])].sort()).toEqual(Object.keys(file.tokens).sort());
  expect(r.host.flash.postFlash?.differences).toContainEqual(expect.objectContaining({ key: 'xvm', backup: 744 }));
});
