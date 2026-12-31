/**
 * The page's account state (ROADMAP A1-06, A1-07): who is signed in, whether this host offers sign-in, the sign-in
 * link and sign-out.
 *
 * - Signing in is a plain link to `/auth/login` (run's CSP has `form-action 'none'`), with the current page as the
 *   return path when it is one the Worker accepts.
 * - Signing out is refused while LIVE (T-S58, RUN_PLAN §3.3 "Logout and account switching are refused while LIVE").
 *   It clears only the session cookie, never `device-safety` (T-S46).
 * - None of this is the D1 gate: authGate.ts asks the Worker again at every gated request. A stale state here can only
 *   show the wrong words, never let a request through.
 */
import { batch, signal } from '@preact/signals';
import { checkingSubject } from '../memberScope.ts';
import { fetchAccount, onMissingSession, postSignOut, type AccountRead, type SignOutResult } from '../cloud/account.ts';

export interface AccountState {
  readonly status: 'checking' | 'signed-in' | 'signed-out' | 'unavailable';
  /** "@login" when signed in. Display only. */
  readonly display: string | null;
  /** This host offers sign-in. */
  readonly signIn: boolean;
  /** The last sign-out refusal or failure, in plain words. */
  readonly message: string | null;
}

export const CHECKING: AccountState = Object.freeze({ status: 'checking', display: null, signIn: false, message: null });

export const accountIdentity = signal<AccountRead['signedIn']>(null);

export const CONNECT_RESTRICTED = 'Connecting is open to testers for now.';

export function connectHint(instruction: string): string {
  return accountIdentity.value?.canConnect === false ? CONNECT_RESTRICTED : instruction;
}

export const accountState = signal<AccountState>(CHECKING);

export function stateFrom(read: AccountRead): AccountState {
  if (read.signedIn !== null) return { status: 'signed-in', display: read.signedIn.display, signIn: read.signIn, message: null };
  return { status: read.failed ? 'unavailable' : 'signed-out', display: null, signIn: read.signIn, message: null };
}

let generation = 0;
let acceptSubject: (next: string | null) => boolean = () => true;

function publish(result: AccountRead, message: string | null = null): AccountState {
  return batch(() => {
    // An outage says nothing about who owns this page. Leave sync paused until a definite answer,
    // without taking the draft, job pane or Resume away from the current operator.
    if (result.failed) {
      const status = accountState.peek().status;
      if (status === 'checking' || status === 'unavailable') accountState.value = stateFrom(result);
      return accountState.peek();
    }
    const accepted = acceptSubject(result.signedIn?.subject ?? null);
    accountIdentity.value = accepted ? result.signedIn : null;
    checkingSubject.value = false;
    accountState.value = accepted ? { ...stateFrom(result), message }
      : { status: 'signed-out', signIn: true, display: null, message };
    return accountState.peek();
  });
}

onMissingSession(() => {
  const started = generation;
  return read => {
    if (started !== generation) return;
    generation++;
    publish(read);
  };
});

export async function refreshAccount(read: () => Promise<AccountRead> = fetchAccount): Promise<AccountState> {
  const started = ++generation;
  checkingSubject.value = true;
  const result = await read();
  return started === generation ? publish(result) : accountState.peek();
}

/** Installed once by the document-lifetime live entry, only on builds with session routes. */
export function watchAccount(boundary: typeof acceptSubject, host: 'site' | 'bench' = 'site'): Promise<void> {
  if (host === 'bench') {
    boundary(null);
    accountState.value = stateFrom({ signedIn: null, signIn: false, failed: false });
    return Promise.resolve();
  }
  // A focus refresh may supersede the first request. Wait for the binding, not that request.
  const ready = new Promise<void>(resolve => {
    acceptSubject = subject => {
      const accepted = boundary(subject);
      if (accepted) resolve();
      return accepted;
    };
  });
  const refresh = (): void => { void refreshAccount().catch(() => undefined); };
  const resume = (): void => { if (document.visibilityState === 'visible') refresh(); };
  window.addEventListener('focus', resume);
  window.addEventListener('online', resume);
  window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
  document.addEventListener('visibilitychange', resume);
  refresh();
  return ready;
}

/** The Worker's return-path rule (workers/run/src/authLogin.ts `safeReturnPath`). */
const RETURN_PATH = /^\/(?![/\\])[a-z0-9/_-]*$/;

/** The sign-in link, coming back to `path` when the Worker would accept it (else to `/`). */
export function signInHref(path: string): string {
  return path.length <= 512 && RETURN_PATH.test(path) && path !== '/' ? `/auth/login?return_to=${encodeURIComponent(path)}` : '/auth/login';
}

export const SIGN_OUT_WHILE_LIVE = 'Disconnect the machine first. Signing out is refused while connected.';
export const SIGN_OUT_FAILED = 'Signing out did not complete. Check the connection and try again.';

/** Signs out, unless a machine is connected. */
export async function signOut(isLive: () => boolean, post: () => Promise<SignOutResult> = () => postSignOut()): Promise<boolean> {
  if (isLive()) {
    accountState.value = { ...accountState.value, message: SIGN_OUT_WHILE_LIVE };
    return false;
  }
  const result = await post();
  if (result === false) {
    accountState.value = { ...accountState.value, message: SIGN_OUT_FAILED };
    return false;
  }
  generation++;
  const message = result === 'local-only'
    ? 'Run cleared this browser’s session. We could not confirm that the session ended on the server. When Accounts is available, choose “Sign out everywhere” there.'
    : null;
  publish({ signedIn: null, signIn: accountState.peek().signIn, failed: false }, message);
  return result === true;
}
