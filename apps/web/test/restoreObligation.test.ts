/** A second update must never replace a restore that is still owed: the add and the first-write mark share one commit. */
import { expect, it } from 'vitest';
import { browserBootloaderMarks, memoryBootloaderMarks, type BootloaderMark } from '../src/machine-worker/bootloaderMark.ts';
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
    const store = {
      add: (value: unknown, key: string) => { if (draft.has(key)) failed = true; else draft.set(key, value); },
      put: (value: unknown, key: string) => { draft.set(key, value); },
    };
    queueMicrotask(() => {
      if (failed) { tx.error = new Error('ConstraintError'); tx.onabort?.(); return; }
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
