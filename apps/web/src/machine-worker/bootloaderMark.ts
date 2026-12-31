/** Browser-local, account-independent quarantine. A committed mark precedes boot entry (proposed H92). */
import type { PortSelector } from '@synthetos/machine';

import type { PendingRestore } from '../firmware/backupRecords.ts';

export interface BootloaderMark {
  readonly nonce: string;
  readonly kind?: 'detected' | 'failed';
  readonly port: PortSelector;
  readonly boardId: string | null;
  readonly recovery: unknown;
  /** Run wrote pages (committed before the first). Absent on older marks: treat as written, the safe reading. */
  readonly wrote?: boolean;
}
export interface BootloaderMarks {
  find(port: PortSelector, boardId?: string): Promise<BootloaderMark | null>;
  unfinished?(boardId: string): Promise<boolean>;
  verified?(mark: BootloaderMark): Promise<void>;
  put(mark: BootloaderMark, pending?: PendingRestore, beforeWrite?: boolean): Promise<void>;
  clear(mark: BootloaderMark): Promise<void>;
}
const key = (p: PortSelector): string => `bootloader#${p.usbVendorId}#${p.usbProductId}`;
const recordKey = (m: BootloaderMark): string => `${key(m.port)}#${JSON.stringify(m.boardId)}`;
const unfinishedKey = (id: string) => 'unfinishedFirmware/' + id;
const pendingRestoreKey = (boardId: string): string => `flashRestorePending/${boardId}`;
const matches = (m: BootloaderMark, p: PortSelector, id?: string): boolean => key(m.port) === key(p) || (id !== undefined && m.boardId === id);

/** Marks for a simulated board. A browser still keeps its owed restore in device safety, where the settings check reads it. */
export function memoryBootloaderMarks(factory: (() => IDBFactory) | null = typeof indexedDB === 'undefined' ? null : () => indexedDB): BootloaderMarks {
  const unfinished = new Map<string, string>();
  const records = new Map<string, BootloaderMark>();
  const transaction = factory === null ? null : safetyTransaction(factory);
  return {
    find: async (p, id) => structuredClone([...records.values()].find(m => matches(m, p, id)) ?? null),
    ...(transaction ? progress(transaction) : {
      unfinished: async (id: string) => unfinished.has(id),
      verified: async (m: BootloaderMark) => {
        if (m.boardId && unfinished.get(m.boardId) === m.nonce) unfinished.delete(m.boardId);
      },
    }),
    put: async (m, pending, beforeWrite) => {
      if (beforeWrite && m.boardId) unfinished.set(m.boardId, m.nonce);
      if ((pending || beforeWrite) && transaction) await transaction<void>('readwrite', (s, done) => {
        if (pending) s.add(pending, pendingRestoreKey(pending.boardId));
        if (beforeWrite && m.boardId) s.put(m.nonce, unfinishedKey(m.boardId));
        done(undefined);
      });
      records.set(recordKey(m), structuredClone(m));
    },
    clear: async m => { if (records.get(recordKey(m))?.nonce === m.nonce) records.delete(recordKey(m)); },
  };
}

/** No memory fallback: unavailable storage refuses both flashing and normal connection. Await transaction COMMIT. */
export function safetyTransaction(factory: () => IDBFactory = () => indexedDB) {
  let database: Promise<IDBDatabase> | undefined;
  const db = (): Promise<IDBDatabase> => database ??= new Promise((resolve, reject) => {
    const r = factory().open('device-safety', 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv'); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('Safety storage is blocked.'));
  });
  const transaction = async <T>(mode: IDBTransactionMode, run: (s: IDBObjectStore, done: (value: T) => void) => void): Promise<T> => {
    const database = await db();
    return new Promise<T>((resolve, reject) => {
      const tx = database.transaction('kv', mode, { durability: 'strict' });
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Safety storage failed.'));
      run(tx.objectStore('kv'), v => { value = v; });
    });
  };
  return transaction;
}

// A banner may release bootloader quarantine. Only successful flash verification
// can retire a write receipt, and only for the attempt that created it.
function progress(tx: ReturnType<typeof safetyTransaction>) {
  return {
    unfinished: (id: string) => tx<boolean>('readonly', (s, done) => {
      const r = s.get(unfinishedKey(id));
      r.onsuccess = () => done(r.result !== undefined);
    }),
    verified: (m: BootloaderMark) => tx<void>('readwrite', (s, done) => {
      if (!m.boardId) return done(undefined);
      const key = unfinishedKey(m.boardId);
      const r = s.get(key);
      r.onsuccess = () => {
        if (r.result === m.nonce) s.delete(key);
        done(undefined);
      };
    }),
  };
}

export function browserBootloaderMarks(factory?: () => IDBFactory): BootloaderMarks {
  const transaction = safetyTransaction(factory);
  return {
    find: (p, id) => transaction('readonly', (s, done) => {
      const r = s.openCursor(IDBKeyRange.bound('bootloader#', 'bootloader$'));
      r.onsuccess = () => {
        const cursor = r.result;
        if (cursor === null) { done(null); return; }
        const mark = cursor.value as BootloaderMark;
        try {
          if (matches(mark, p, id)) done(mark);
          else cursor.continue();
        } catch { s.transaction.abort(); }
      };
    }),
    ...progress(transaction),
    put: (m, pending, beforeWrite) => transaction<void>('readwrite', (s, done) => {
      // One commit before page zero. add() refuses to replace a prior obligation.
      if (pending) s.add(pending, pendingRestoreKey(pending.boardId));
      if (beforeWrite && m.boardId) s.put(m.nonce, unfinishedKey(m.boardId));
      s.put(m, recordKey(m));
      done(undefined);
    }),
    clear: m => transaction<void>('readwrite', (s, done) => {
      const r = s.get(recordKey(m));
      r.onsuccess = () => { if ((r.result as BootloaderMark | undefined)?.nonce === m.nonce) s.delete(recordKey(m)); done(undefined); };
    }),
  };
}
