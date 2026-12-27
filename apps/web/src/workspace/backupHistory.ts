import { computed, signal } from '@preact/signals';
import { accountIdentity } from '../live/account.ts';
import { librarySyncView } from './cloud/librarySync.ts';
import { readStored, writeStored } from './storage.ts';

type Collection = 'library' | 'projects';
const month = 30 * 86400000;
const fallback = new Map<string, number>();
export const backupScope = computed(() => librarySyncView.value.mode === 'account'
  ? 'account.' + (accountIdentity.value?.subject ?? 'unknown') : 'browser');
export const historyChanged = signal(0);
const key = (what: Collection, scope: string) => `backup.${what}.${scope}`;

/** The browser reports starting a download, not whether the person kept the file. */
export function recordExport(what: Collection, scope = backupScope.peek()): void {
  const name = key(what, scope);
  const now = Date.now();
  if (writeStored(name, now)) fallback.delete(name);
  else fallback.set(name, now);
  historyChanged.value = historyChanged.peek() + 1;
}

export function lastExport(what: Collection, scope: string): number | null {
  const name = key(what, scope);
  const date = readStored(name, (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= Date.now());
  return fallback.get(name) ?? date;
}

export function backupDue(count: number, other: number, date: number | null, now = Date.now()): boolean {
  return count > 0 && count + other > 3 && (date === null || now - date >= month);
}
