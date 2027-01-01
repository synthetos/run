import { sha256Hex } from '@synthetos/flasher';
import { simFirmwareImage, simHex } from '@synthetos/testkit';
import { mappedRestore } from '../src/machine-worker/mappedRestore.ts';
import { currentSettings } from '../src/machine-worker/settingGuard.ts';
import { planSettingsWrite, settingsReadGroups, settingsSchemaFor } from '@synthetos/schema';
import { expect, it } from 'vitest';
import { backupBlocked, SettingsBackup } from '../src/live/backup.ts';
import { type Rig, flashFixture, releaseList, rig } from './firmwareRig.ts';

it.each([false, true])('takes a stock 440.20 v8 through a verified update (captured EEPROM outcome: %s)', async replay => {
  const build = { fb: 440.20, fv: 0.97, hv: 8, layout: 44020 };
  // In-memory simulator only. No image or catalogue leaves this test.
  const target = { fb: 450.07, fv: 0.97, hv: 8, layout: 10004 };
  const hex = simHex(simFirmwareImage(target, 0x8800, 45007));
  const image = { hex, sha256: await sha256Hex(hex), size: hex.length, file: 'sim-450.07.hex', fb: target.fb, hv: 8 };
  const list = await releaseList(450.01);
  const release = { ...list.boards[0]!.releases[0]!, ...image, simulatorOnly: true };
  const releases = { ...list, boards: [{ hv: 8, minimumFb: 450.01, releases: [release] }] };
  const r = rig({ releases, board: { flash: simFirmwareImage(build, 0x8000, 44020), id: 'OLD-1',
    eeprom: { __build: 440.20, xvm: replay ? 800 : 744, uda0: 0x1a2b, ...(replay ? { bjd: 0, cjd: 0 } : {}) },
    replayStock44020: replay } });
  await r.connect();
  const session = r.host.session;
  expect(session.snapshot.classification).toMatchObject({ dialectId: 'tinyg-440', mode: 'readOnly', upgradeOffer: true });
  expect(backupBlocked(session.snapshot)).toBeNull();
  const file = await readStock(r, replay ? 800 : 744);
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
  await verifyRestore(r, file.tokens, replay);
});

async function readStock(r: Rig, xvm: number) {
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
  expect(file.tokens['xvm']).toBe(xvm);
  expect(file.tokens['uda0']).toBe('0x1a2b');
  expect(file.units.unit).toBe(1);
  return file;
}

async function verifyRestore(r: Rig, tokens: Readonly<Record<string, number | string>>, replay: boolean) {
  const session = r.host.session;
  await r.readAll();
  expect(await r.host.flash.compare()).toMatchObject({ ok: true });
  const comparison = r.host.flash.postFlash?.comparison;
  if (!comparison) throw new Error('Missing comparison after flash');
  expect(comparison.compared).toContain('xvm');
  expect(comparison.excluded).toContain('g54x');
  expect([...comparison.compared, ...comparison.excluded].sort()).toEqual(Object.keys(tokens).sort());
  // Bench backups/after-440.20-to-450.07-update.json, 2026-12-30.
  if (replay) {
    checkUnmapped(r, tokens);
    expect(r.host.flash.postFlash?.differences).toContainEqual(expect.objectContaining({ key: 'zsn', backup: 0 }));
    expect(currentSettings(session.snapshot, 'tinyg-en')).toMatchObject({ zsn: 4, zsx: 1, xsn: 1, xjm: 20, zsv: 400 });
  } else expect(r.host.flash.postFlash?.differences).toContainEqual(expect.objectContaining({ key: 'xvm', backup: 744 }));
  const board = currentSettings(session.snapshot, 'tinyg-en');
  // 450.07 derives the same A rates as 440.20. No over-range rewrite.
  expect(board).toMatchObject({ avm: 230400, afr: 230400 });
  const proposed = r.host.flash.postFlash!.differences.map(d => ({ key: d.key, value: d.backup }));
  const plan = planSettingsWrite('tinyg-en', proposed, board);
  expect(plan.ok ? [] : plan.refused).toEqual([]);
  if (!plan.ok) return;
  expect(await r.call({ v: 3, kind: 'flash', command: { op: 'restorePositionVerify' } })).toMatchObject({ ok: true });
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

function checkUnmapped(r: Rig, tokens: Readonly<Record<string, number | string>>) {
  const session = r.host.session;
  // UF-2: legal on the source with unused B/C, refused on the target.
  expect(tokens).toMatchObject({ bjd: 0, cjd: 0 });
  expect(currentSettings(session.snapshot, 'tinyg-en')).toMatchObject({ bjd: 0.05, cjd: 0.05 });
  const board = currentSettings(session.snapshot, 'tinyg-en');
  const { bjd, ...partial } = board;
  expect(bjd).toBe(0.05);
  const missing = mappedRestore('tinyg-en', tokens, partial, { fb: 450.07, sourceFb: 440.20 });
  expect(missing.diff.changes).toContainEqual({ key: 'bjd', value: 0 });
  const equal = mappedRestore('tinyg-en', tokens, { ...board, bjd: 0 }, { fb: 450.07, sourceFb: 440.20 });
  expect(equal.diff.same).toBe(missing.diff.same + 1);
  expect(equal.kept).toEqual(['cjd (backup 0, board 0.05)']);
  expect(r.host.flash.postFlash?.comparison?.excluded).toEqual(expect.arrayContaining(['bjd', 'cjd']));
  for (const key of ['bjd', 'cjd']) {
    expect(r.host.flash.postFlash?.restoreNotes?.filter(line => line.includes(key))).toHaveLength(1);
  }
}
