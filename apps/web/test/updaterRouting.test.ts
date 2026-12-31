import { settingsSchemaFor } from '@synthetos/schema';
/**
 * Update to X on a connected board is the normal update (owner report 2026-11-20): a failed-update view left in the
 * snapshot from the bootloader probe must not route it to recovery ("Disconnect before recovery.") or skip the
 * settings backup. Recovery is only for a board that is not connected and was found in its bootloader.
 */
import { expect, it } from 'vitest';
import type { FlashCommand, SnapshotMessage } from '../src/machine-worker/rpc.ts';
import { memoryRepository, pendingKey } from '../src/firmware/store.ts';
import { FirmwareUpdater, type UpdaterDeps } from '../src/firmware/updater.ts';
import { simHex, simImage } from '@synthetos/testkit';
import { INCOMPLETE_BACKUP } from '../src/firmware/backupGuard.ts';

const BOARD = { id: '3Y2462-WWR', hv: 8, fb: 449.01, fv: 0.97 };
const STALE = { phase: 'failed', bootloader: { startAllowed: false }, board: BOARD, recoveryOffered: true, marked: true };
const backupOf = (unanswered: { token: string }[] = []) => ({ board: { ...BOARD, dialect: 'tinyg-en' }, tokens: { st: 1 }, takenAt: '2026-12-31T10:00:00Z', unanswered, units: { unit: 1 } }) as never;

function updater(message: SnapshotMessage, deps: Partial<UpdaterDeps> = {}) {
  const sent: FlashCommand[] = [];
  let backups = 0;
  const m = new Map<string, unknown>();
  const u = new FirmwareUpdater({
    flash: (c) => { sent.push(c); return Promise.resolve(null); },
    settingsBackup: () => { backups++; return Promise.resolve(backupOf()); },
    repo: memoryRepository(),
    store: { get: (k: string) => Promise.resolve(m.get(k)), set: (k: string, v: unknown) => Promise.resolve(void m.set(k, v)), delete: (k: string) => Promise.resolve(void m.delete(k)), keys: () => Promise.resolve([]) } as never,
    now: () => new Date('2026-11-20T10:00:00Z'),
    onChange: () => undefined,
    reread: () => undefined,
    boardSettings: () => ({}),
    stageRestore: () => undefined,
    readInputs: () => Promise.resolve(null),
    setInterval: () => null,
    clearInterval: () => undefined,
    ...deps,
  });
  u.onSnapshot(message, false, '');
  return { u, sent, m, backups: () => backups };
}

const request = { source: { kind: 'release' as const, hv: 8, fb: 450.06, file: 'tinyg-450.06.hex' }, hex: simHex(simImage('update')), name: 'tinyg-450.06.hex' };

it('connected, with a stale bootloader view: the normal update, with the settings backup', async () => {
  const r = updater({ snapshot: { base: 'CONNECTED_UNKNOWN', epoch: 1, identity: { id: BOARD.id, hv: 8, fb: 449.01 } }, flash: STALE } as unknown as SnapshotMessage);
  expect(await r.u.start(request)).toBeNull();
  expect(r.backups()).toBe(1);
  expect(r.sent).toEqual([{ op: 'checkFlash' }, expect.objectContaining({ op: 'begin', recovery: false })]);
});

it('not connected, a board found in its bootloader with its hardware confirmed: recovery', async () => {
  const r = updater({ snapshot: { base: 'NOT_CONNECTED', epoch: 1, identity: null }, flash: STALE } as unknown as SnapshotMessage);
  expect(await r.u.start(request)).toBeNull();
  expect(r.backups()).toBe(0);
  expect(r.sent).toEqual([expect.objectContaining({ op: 'begin', recovery: true })]);
});

const connected = { snapshot: { base: 'CONNECTED_UNKNOWN', epoch: 1, identity: BOARD } } as unknown as SnapshotMessage;
it.each(['restoreRequired', 'switchCheck'])('reports the outstanding %s without replacing the backup', async phase => {
  const r = updater({ ...connected, postFlash: { boardId: BOARD.id, phase } } as SnapshotMessage);
  r.m.set(pendingKey(BOARD.id), 'original');
  expect(await r.u.start(request)).toBe(phase === 'switchCheck' ? 'Check your limit switches. The update changed the switch settings.' : 'Restore your settings first: the update changed them.');
  expect(r.m.get(pendingKey(BOARD.id))).toBe('original');
  expect(r.sent).toEqual([]);
});

it('every update writes nothing until the backup it stored holds every setting', async () => {
  const incomplete = updater(connected, { settingsBackup: async () => backupOf([{ token: 'xvm' }]) });
  expect(await incomplete.u.start(request)).toBe(INCOMPLETE_BACKUP);
  expect(incomplete.sent.some(c => c.op === 'begin')).toBe(false);
  expect(incomplete.m.has(pendingKey(BOARD.id))).toBe(false);
  const complete = updater(connected, { settingsBackup: async () => backupOf() });
  expect(await complete.u.start(request)).toBeNull();
  expect(complete.sent).toContainEqual(expect.objectContaining({ op: 'begin', settingsBackup: 'saved', recovery: false }));
});

it('a connected board whose settings could not be read writes nothing; only the bootloader goes without', async () => {
  const unread = updater(connected, { settingsBackup: async () => null });
  expect(await unread.u.start(request)).toBe(INCOMPLETE_BACKUP);
  expect(unread.sent.some(c => c.op === 'begin')).toBe(false);
  expect(unread.m.has(pendingKey(BOARD.id))).toBe(false);
});

it('a thrown begin releases its own pending record for retry', async () => {
  const r = updater(connected, {
    settingsBackup: async () => backupOf(),
    flash: async command => { if (command.op === 'checkFlash') return null; throw new Error('send failed'); },
  });
  expect(await r.u.start(request)).toBe('send failed');
  expect(r.m.has(pendingKey(BOARD.id))).toBe(false);
});

it('ignores a late compare refusal after the worker has already advanced', async () => {
  let reply!: (reason: string) => void;
  const result = new Promise<string>(resolve => { reply = resolve; });
  const r = updater(connected, { flash: () => result });
  const snapshot = (phase: string) => ({ ...connected, postFlash: { boardId: BOARD.id, phase } } as SnapshotMessage);
  r.u.onSnapshot(snapshot('awaitingRead'), true, 'first');
  r.u.onSnapshot(snapshot('switchCheck'), true, 'first');
  reply('No update to check.');
  await result;
  await Promise.resolve();
  expect(r.u.step.kind).toBe('idle');
});

it('marks only current compare failures for the restore card', async () => {
  const r = updater(connected, { flash: async () => 'Safety storage failed.' });
  const m = { ...connected, postFlash: { boardId: BOARD.id, phase: 'awaitingRead' } } as SnapshotMessage;
  r.u.onSnapshot(m, true, 'first');
  await Promise.resolve();
  expect(r.u.step).toMatchObject({ kind: 'failed', source: 'compare' });
});

it.each([{ job: { phase: 'ready' } }, { job: { phase: 'running' } }, { motion: { op: 'home' } }, { settingWrite: { phase: 'writing' } }])('refuses a busy update before backup: %j', async busy => {
  const r = updater({ ...connected, snapshot: { ...connected.snapshot, ...busy } } as SnapshotMessage);
  expect(await r.u.start(request)).toContain('Something else is in progress');
  expect(r.backups()).toBe(0);
  expect(r.sent).toEqual([]);
});

it.each(['absent', 'missing member', 'missing group', 'inches'])('does not start a 440.20 update with a backup that cannot restore (%s)', async cause => {
  const identity = { ...BOARD, fb: 440.20 };
  const snapshot = { ...connected.snapshot, identity };
  const tokens = Object.fromEntries([...settingsSchemaFor('tinyg-440').table.tokens.values()]
    .filter(t => t.persist && (cause !== 'missing member' || t.token !== 'zsn')).map(t => [t.token, 1]));
  const r = updater({ snapshot } as SnapshotMessage, {
    settingsBackup: async () => cause === 'absent' ? null : {
      board: { ...identity, dialect: 'tinyg-440' }, tokens, takenAt: '2026-12-30T00:00:00Z',
      units: { unit: cause === 'inches' ? 0 : 1 }, unanswered: cause === 'missing group' ? [{ token: 'z' }] : [],
    } as never,
  });
  expect(await r.u.start(request)).toMatch(cause === 'inches' ? /millimetres/ : /complete the backup/);
  expect(r.sent).toEqual([{ op: 'checkFlash' }]);
  expect(r.m.has(pendingKey(BOARD.id))).toBe(false);
});

it('a cancelled backup cannot leave a restore obligation and the next update starts in the same tab', async () => {
  const r = updater(connected, { settingsBackup: async () => backupOf() });
  expect(await r.u.start(request)).toBeNull();
  await r.u.cancel();
  r.u.onSnapshot({ ...connected, flash: { ...STALE, wrote: false, message: 'Cancelled' } } as SnapshotMessage, false, '');
  r.u.onSnapshot({ ...connected, snapshot: { ...connected.snapshot, epoch: 2 } }, true, 'again');
  expect(await r.u.start(request)).toBeNull();
  expect(r.m.has(pendingKey(BOARD.id))).toBe(false);
  expect(r.sent.filter(c => c.op === 'begin')).toHaveLength(2);
});

it('an old comparison cannot mask a new outstanding restore obligation after reconnect', async () => {
  const r = updater(connected);
  r.m.set(pendingKey(BOARD.id), { boardId: BOARD.id, baseline: { st: 1 } });
  r.u.onSnapshot({ ...connected, flasher: true, snapshot: { ...connected.snapshot, epoch: 2 },
    postFlash: { phase: 'clear', boardId: BOARD.id } } as SnapshotMessage, true, 'again');
  await Promise.resolve();
  expect(r.sent).toContainEqual({ op: 'lock', boardId: BOARD.id, baseline: { st: 1 } });
});
