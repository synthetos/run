/** One immutable storage namespace per workspace document. Account records already carry their own namespace. */
import { effect, signal } from '@preact/signals';

let owner: string | null = null;
export const storageReady = signal(true);
export const retired = signal(false);
export const checkingSubject = signal(false);

/** Editors inherit the immutable subject of their document, including deferred blur and file callbacks. */
export function canEdit(): boolean {
  return !retired.peek();
}

export function requireEditor(): void {
  if (!canEdit()) throw new Error('This account session has ended.');
}

/** The entire JS document (including future signals, closures and workers) belongs to one subject.
 * Never publish a second subject into it. Detach the workspace immediately, but keep a live port
 * and its stop controls until the operator disconnects. Only then can a fresh document take over. */
export function documentBoundary(live: () => boolean, load: () => void, reload: () => void) {
  let initialized = false;
  const waiting = signal(false);
  effect(() => {
    if (waiting.value && !live()) {
      waiting.value = false;
      reload();
    }
  });
  return (next: string | null): boolean => {
    if (!initialized) {
      initialized = true;
      bindMember(next);
      load();
      storageReady.value = true;
    }
    if (!retired.peek() && next === owner) return true;
    retired.value = true;
    waiting.value = next !== null;
    return false;
  };
}

export function bindMember(subject: string | null): void {
  owner = subject;
}

export function memberKey(key: string): string {
  return owner === null ? key : 'member/' + encodeURIComponent(owner) + '/' + key;
}

/** Keep existing account uploads and pending blobs addressable in the shared database. */
export function recordNamespace() {
  const prefix = memberKey('');
  const account = owner === null ? null : 'account/' + encodeURIComponent(owner) + '/';
  return {
    key(id: string): string {
      return account !== null && id.startsWith(account) ? id : prefix + id;
    },
    visible(id: IDBValidKey): string[] {
      if (typeof id !== 'string') return [];
      if (id.startsWith('account/')) return account !== null && id.startsWith(account) ? [id] : [];
      if (prefix === '' && id.startsWith('member/')) return [];
      return id.startsWith(prefix) ? [id.slice(prefix.length)] : [];
    },
  };
}
