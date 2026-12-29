/** One immutable storage namespace per workspace document. Account records already carry their own namespace. */
import { signal } from '@preact/signals';

let owner: string | null = null;
export const storageReady = signal(true);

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
