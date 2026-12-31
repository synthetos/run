import { expect, it } from 'vitest';
import { restoreChanges, settingsSchemaFor } from '@synthetos/schema';
import { mappedRestore } from '../src/machine-worker/mappedRestore.ts';
import { PostFlashLock } from '../src/machine-worker/postFlashLock.ts';
import { currentSettings } from '../src/machine-worker/settingGuard.ts';
import { rig } from './firmwareRig.ts';

const stock = Object.fromEntries([...settingsSchemaFor('tinyg-440').table.tokens.values()]
  .filter(t => t.persist).map(t => [t.token, 1]));
it.each([['xsn', 7, 1], ['1po', 2, 0], ['1mi', 16, 8], ['1ma', 6, 0], ['xsv', 0, 500]] as const)(
  'retains %s as a blocking difference even with a complete 440 backup', (key, value, current) => {
    const result = mappedRestore('tinyg-en', { ...stock, [key]: value }, { ...stock, [key]: current }, { fb: 450.07, sourceFb: 440.20 });
    expect(result.diff.changes).toContainEqual({ key, value });
    expect(result.kept).toEqual([]);
  });
it('never removes a non-tuning change from the normal restore plan', () => {
  const baseline = Object.fromEntries(Object.keys(stock).map(key => [key, -12345]));
  const before = restoreChanges('tinyg-en', baseline, stock, 450.07);
  const after = mappedRestore('tinyg-en', baseline, stock, { fb: 450.07, sourceFb: 440.20 });
  expect(before.changes.length).toBeGreaterThan(60);
  expect(after.diff.changes).toEqual(expect.arrayContaining(before.changes.filter(c => !/^[xyzabc](jd|jm|vm|fr|ra)$/.test(c.key))));
});
it.each([undefined, null, 450.07])('does not infer migration from shape, source %s', source => {
  const result = mappedRestore('tinyg-en', { ...stock, bjd: 0 }, { ...stock, bjd: 0.05 }, { fb: 450.07, sourceFb: source });
  expect(result.diff.changes).toContainEqual({ key: 'bjd', value: 0 });
});
it('names both values for a verified migration', () => {
  const result = mappedRestore('tinyg-en', { ...stock, bjd: 0 }, { ...stock, bjd: 0.05 }, { fb: 450.07, sourceFb: 440.20 });
  expect(result.kept).toEqual(['bjd (backup 0, board 0.05)']);
});

it('requires the exact original local backup for a legacy obligation, even if reserved later', async () => {
  const { legacySource, recordedSource } = await import('../src/machine-worker/restoreSource.ts');
  const { settingsRecord } = await import('../src/firmware/store.ts');
  const file = { takenAt: 'earlier', board: { id: 'B', fb: 440.20, dialect: 'tinyg-440' }, units: { unit: 1 }, tokens: stock } as Parameters<typeof settingsRecord>[0];
  const record = settingsRecord(file, 'before-update');
  const p = { boardId: 'B', baseline: stock, backupId: record.id, at: 'later', unit: 1 };
  expect(legacySource(p, record)).toBe(440.20);
  expect(legacySource(p)).toBeNull();
  for (const patch of [{ unit: 0 }, { boardId: 'other' }, { backupId: 'other' }, { baseline: { ...stock, xsn: 7 } }]) {
    expect(legacySource({ ...p, ...patch }, record)).toBeNull();
  }
  expect(legacySource(p, settingsRecord(file, 'import'))).toBeNull();
  expect(legacySource(p, { ...record, dialect: 'tinyg-en' })).toBeNull();
  expect(await recordedSource({ ...p, sourceFb: null })).toBeNull();
});

it('replays the profile-oldfix440 backup and both 450.07 reads without rewriting migrated values', async () => {
  const { beforeUpdate, afterUpdate } = await import('./stock440Capture.ts');
  const { legacySource } = await import('../src/machine-worker/restoreSource.ts');
  const { settingsRecord } = await import('../src/firmware/store.ts');
  const file: Parameters<typeof settingsRecord>[0] = {
    format: 'synthetos-run-settings-backup', version: 1, reason: 'manual', takenAt: '2026-12-30T09:00:11.012Z',
    board: { id: beforeUpdate.id, fb: 440.20, dialect: 'tinyg-440', fv: 0.97, hv: 8, hp: 1, fbs: null },
    units: { unit: 1, label: 'mm', g21Sent: false, note: '' },
    method: 'Read only', groups: {}, tokens: beforeUpdate, unanswered: [],
  };
  const record = settingsRecord(file, 'before-update');
  const p = { boardId: beforeUpdate.id, baseline: beforeUpdate, backupId: record.id, at: '2026-12-30T09:00:11.021Z', unit: 1 };
  const sourceFb = legacySource(p, record);
  expect(sourceFb).toBe(440.20);
  expect(Object.keys(beforeUpdate)).toHaveLength(230);
  expect(Object.keys(afterUpdate)).toHaveLength(186);
  const target = { fb: 450.07, sourceFb };
  const initial = mappedRestore('tinyg-en', beforeUpdate, afterUpdate, target);
  expect(initial.diff.changes).toEqual([{ key: 'zsn', value: 0 }]);
  expect(initial.kept).toEqual(['bjd (backup 0, board 0.05)', 'cjd (backup 0, board 0.05)']);
  const afterSwitchWrite = mappedRestore('tinyg-en', beforeUpdate, { ...afterUpdate, zsn: 0 }, target);
  expect(afterSwitchWrite.diff.changes).toEqual([]);
  expect(afterSwitchWrite.kept).toEqual(initial.kept);
});

it('keeps the worker locked for each rejected non-tuning value, even beside a kept tuning key', async () => {
  const r = rig({ board: { eeprom: { __layout: 10002, xsn: 1, '1po': 0, '1mi': 8, '1ma': 0, xsv: 500, bjd: 0.05 } } });
  await r.connect();
  await r.readAll();
  const session = r.host.session;
  const id = session.snapshot.identity?.id;
  if (!id) throw new Error('Expected a connected board');
  const board = currentSettings(session.snapshot, 'tinyg-en');
  const lock = new PostFlashLock({ session, source: { kind: 'fake', request: async () => null }, onChange: () => {} });
  for (const [key, backup, current] of [['xsn', 7, 1], ['1po', 2, 0], ['1mi', 16, 8], ['1ma', 6, 0], ['xsv', 0, 500]] as const) {
    expect(board[key]).toBe(current);
    lock.arm(id, { ...stock, ...board, bjd: 0, [key]: backup }, 440.20);
    expect(await lock.compare()).toMatchObject({ ok: true });
    expect(lock.view?.phase).toBe('restoreRequired');
    expect(lock.view?.differences).toEqual([{ key, backup, board: current }]);
    expect(lock.view?.restoreNotes).toContain(`Run can’t restore ${key}. This firmware doesn’t accept the backed-up value.`);
    expect(lock.lockReason('motion')).not.toBeNull();
    expect(lock.lockReason('job')).not.toBeNull();
    expect(lock.lockReason('setting', { key, value: current })).not.toBeNull();
    expect(lock.view?.restoreNotes).toContain('The board keeps its current values for bjd (backup 0, board 0.05).');
  }
});

it.each([[440.20,450.07],[450.07,450.08],[null,450.07]] as const)('keeps unusable spindle pairs together on %s to %s', (sourceFb, fb) => {
  const board = { p1csl: 1000, p1csh: 2000, p1wsl: 1000, p1wsh: 2000 };
  const backup = { p1csl: 0, p1csh: 0, p1wsl: 500 };
  const result = mappedRestore('tinyg-en', backup, board, { fb, sourceFb });
  expect(result.diff.changes).toEqual([]);
  expect(result.kept).toEqual(expect.arrayContaining(['p1csl (backup 0, board 1000)', 'p1csh (backup 0, board 2000)', 'p1wsl (backup 500, board 1000)']));
});

it.each([440.20, 450.07])('keeps the obligation across an interrupted range restore from %s', async sourceFb => {
  const r = rig({ board: { eeprom: { __layout: 10002, p1csl: 1000, p1csh: 10000, zsn: 1 } } });
  await r.connect();
  await r.readAll();
  const session = r.host.session;
  const identity = session.snapshot.identity;
  if (!identity?.id) throw new Error('Expected a connected board');
  const id = identity.id;
  const target = sourceFb === 440.20 ? 450.07 : 450.08;
  const snapshot = session.snapshot;
  const values = { ...snapshot.values };
  const fixture = { get snapshot() { return { ...snapshot, identity: { ...identity, fb: target }, values }; } };
  const lock = new PostFlashLock({ session: fixture as typeof session, source: { kind: 'fake', request: async () => null }, onChange: () => {} });
  lock.restoreLock(id, { p1csl: 0, p1csh: 0 });
  expect(await lock.compare()).toEqual({ ok: true });
  expect(lock.view?.phase).toBe('clear');
  expect(lock.view?.offsets).toEqual({ read: false, changes: [] });
  expect(lock.view?.restoreNotes).toHaveLength(2);
  expect(lock.view?.restoreNotes?.[1]).toBe('Work offsets were not compared.');
  expect(lock.view?.restoreNotes?.[0]).toContain('The board keeps its current values for p1csh (backup 0, board 10000), p1csl (backup 0, board 1000)');
  lock.arm(id, { p1csl: 5000, p1csh: 20000, zsn: 0 }, sourceFb);
  const compare = async () => {
    expect(await lock.compare()).toEqual({ ok: true });
    return lock.view?.differences.map(d => d.key);
  };
  expect(await compare()).toEqual(['p1csh', 'p1csl', 'zsn']);
  const verified = (key: string, value: number) => {
    expect(lock.lockReason('setting', { key, value })).toBeNull();
    values[key] = { status: 0, at: r.clock.now() + 1, value };
  };
  verified('p1csh', 20000);
  expect(await compare()).toEqual(['p1csl', 'zsn']);
  expect(lock.view?.phase).toBe('restoreRequired');
  expect(await compare()).toEqual(['p1csl', 'zsn']);
  verified('p1csl', 5000);
  verified('zsn', 0);
  expect(await compare()).toEqual([]);
  expect(lock.view?.phase).toBe('switchCheck');
});
