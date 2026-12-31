/** A second update must never replace a restore that is still owed: the add and the first-write mark share one commit. */
import { expect, it } from 'vitest';
import { browserBootloaderMarks, memoryBootloaderMarks, type BootloaderMark } from '../src/machine-worker/bootloaderMark.ts';
import { rig } from './firmwareRig.ts';
import { PostFlashLock } from '../src/machine-worker/postFlashLock.ts';
import { mappedRestore } from '../src/machine-worker/mappedRestore.ts';
import type { PendingRestore } from '../src/firmware/backupRecords.ts';

const mark: BootloaderMark = { nonce: 'second', port: { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 }, boardId: 'B1', recovery: null, wrote: true };
const pending = (zsn: number): PendingRestore => ({ boardId: 'B1', baseline: { zsn }, backupId: `settings/B1/${zsn}`, at: '2026-12-30T08:00:00Z', unit: 1 });
const KEY = 'flashRestorePending/B1';

/** IndexedDB's one rule that matters here: add() on an existing key aborts the whole transaction. */
function database(records: Map<string, unknown>): IDBFactory {
  const transaction = () => {
    const draft = new Map(records);
    let failed = false;
    const tx = { error: null as Error | null, oncomplete: null as (() => void) | null, onabort: null as (() => void) | null, objectStore: () => store };
    const requests: (() => void)[] = [];
    const store = {
      get: (key: string) => {
        const request = { result: draft.get(key), onsuccess: null as (() => void) | null };
        requests.push(() => request.onsuccess?.());
        return request;
      },
      delete: (key: string) => draft.delete(key),
      add: (value: unknown, key: string) => { if (draft.has(key)) failed = true; else draft.set(key, value); },
      put: (value: unknown, key: string) => { draft.set(key, value); },
    };
    queueMicrotask(() => {
      if (failed) { tx.error = new Error('ConstraintError'); tx.onabort?.(); return; }
      for (const request of requests) request();
      records.clear();
      for (const [key, value] of draft) records.set(key, value);
      tx.oncomplete?.();
    });
    return tx;
  };
  const open = () => {
    const request = { result: { transaction }, onsuccess: null as (() => void) | null };
    queueMicrotask(() => request.onsuccess?.());
    return request;
  };
  return { open } as unknown as IDBFactory;
}

it('refuses the first-write mark while an earlier restore is still owed, and keeps that restore', async () => {
  const owed = pending(1);
  const records = new Map<string, unknown>([[KEY, owed]]);
  await expect(browserBootloaderMarks(() => database(records)).put(mark, pending(0))).rejects.toThrow('ConstraintError');
  expect([...records]).toEqual([[KEY, owed]]);
});

it('keeps the owed restore of a simulated board in device safety, and its mark in memory', async () => {
  const records = new Map<string, unknown>();
  const marks = memoryBootloaderMarks(() => database(records));
  await marks.put(mark, pending(0));
  expect([...records]).toEqual([[KEY, pending(0)]]);
  expect(await marks.find(mark.port)).toEqual(mark);
  await expect(marks.put({ ...mark, nonce: 'third' }, pending(1))).rejects.toThrow('ConstraintError');
  expect(await marks.find(mark.port)).toEqual(mark);
  expect(records.get(KEY)).toEqual(pending(0));
});

it('saves the restore and the mark together when nothing is owed', async () => {
  const records = new Map<string, unknown>();
  await browserBootloaderMarks(() => database(records)).put(mark, pending(0));
  expect(records.get(KEY)).toEqual(pending(0));
  expect([...records.values()]).toContainEqual(mark);
  expect(records.size).toBe(2);
});

it('keeps an interrupted write across a banner, reload and another tab until that exact write verifies', async () => {
  const records = new Map<string, unknown>();
  const open = () => browserBootloaderMarks(() => database(records));
  const first = open();
  await first.put(mark, pending(0), true);
  await first.clear(mark);
  const second = open();
  expect(await second.unfinished?.('B1')).toBe(true);
  expect(await second.unfinished?.('B2')).toBe(false);
  const retry = { ...mark, nonce: 'retry' };
  await second.put(retry, undefined, true);
  await first.verified?.(mark);
  expect(await open().unfinished?.('B1')).toBe(true);
  await second.verified?.(retry);
  expect(await open().unfinished?.('B1')).toBe(false);
  expect(records.get(KEY)).toEqual(pending(0));
});

it('never stages work offsets alongside restorable settings or makes them a restore obligation', () => {
  const backup = { g54x: 120, g57y: 20, g59c: 83 };
  const current = { g54x: 0, g57y: 0, g59c: 0 };
  const builds = { sourceFb: 450.07, fb: 450.08 };
  expect(mappedRestore('tinyg-en', backup, current, builds).diff.changes).toEqual([]);
  const { diff } = mappedRestore('tinyg-en', { ...backup, zsn: 1 }, { ...current, zsn: 0 }, builds);
  expect(diff.changes.map(c => c.key)).toEqual(['zsn']);
});

it('compares the freshly read offsets while releasing the ordinary settings lock', async () => {
  const r = rig();
  await r.connect();
  await r.readAll();
  const session = r.host.session;
  const id = session.snapshot.identity?.id;
  if (!id) throw Error('board id missing');
  const lock = new PostFlashLock({ session, source: { kind: 'fake', request: async () => null }, onChange: () => {} });
  const before = Object.fromEntries([54, 55, 56, 57, 58, 59].flatMap(n => [...'xyzabc'].map(axis => ['g' + n + axis, 0])));
  lock.restoreLock(id, { ...before, g54x: 125.4 });
  expect(await lock.compare()).toEqual({ ok: true });
  expect(lock.view?.phase).toBe('clear');
  expect(lock.view?.offsets).toEqual({ read: true, changes: [{ offset: 'G54', axis: 'X', before: 125.4, now: 0 }] });
  expect(lock.view?.restoreNotes).not.toContain('Work offsets were not compared.');
});
