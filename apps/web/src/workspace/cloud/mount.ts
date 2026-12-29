import { supportsAccountSync } from './syncHost.ts';
import { effect } from '@preact/signals';
import { allowed } from '@synthetos/safety';
import { accountIdentity, refreshAccount } from '../../live/account.ts';
import { checkingSubject, retired } from '../../memberScope.ts';
import { accountDataFetch } from '../../cloud/accountData.ts';
import { filesClient } from '../../cloud/filesClient.ts';
import { localProjectContext } from '../../projects/browserStore.ts';
import { recordsClient } from '../../cloud/recordsClient.ts';
import type { WorkspaceModel } from '../model.ts';
import { startLibrarySync } from './librarySync.ts';
/** Page side only. The normative cloudSync matrix gates reads, writes, imports and retries alike. */
export function mountLibrarySync(model: WorkspaceModel, hostname = location.hostname): () => void {
  if (!supportsAccountSync(hostname)) return () => {};
  let active: ReturnType<typeof startLibrarySync> | null = null; let subject: string | null = null; let generation = 0;
  const canSync = () => {
    if (checkingSubject.value || retired.value) return false;
    const snapshot = model.live.value.message?.snapshot;
    return allowed({ base: snapshot?.base ?? 'NOT_CONNECTED', overlays: snapshot?.overlays ?? [], classified: snapshot?.classification != null, enqCapable: false }, 'cloudSync').allowed;
  };
  let lastAllowed: boolean | undefined;
  const dispose = effect(() => {
    const identity = accountIdentity.value;
    const enabled = canSync();
    if (subject !== (identity?.subject ?? null)) {
      generation++; active?.stop(); active = null; subject = identity?.subject ?? null;
      if (identity !== null) {
        let storage: Storage | null = null; try { storage = globalThis.localStorage; } catch { /* blocked storage */ }
        const current = generation;
        const send = accountDataFetch(identity.subject, () => {
          // refreshAccount synchronously closes canSync and aborts the active
          // runner. Only a definite session read can resume or retire this page.
          if (current === generation && !retired.peek()) void refreshAccount();
        });
        void localProjectContext().then(context => {
          if (current !== generation) return;
          active = startLibrarySync({ projects: { ...context, files: filesClient(send) }, subject: identity.subject, display: identity.display, storage, client: recordsClient(send), allowed: canSync, setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>) });
        });
      }
    }
    // A regular status report must not bypass the retry backoff.
    if (enabled !== lastAllowed) active?.wake();
    lastAllowed = enabled;
  });
  return () => { generation++; dispose(); active?.stop(); };
}
