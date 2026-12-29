import { type AccountRead, readSession } from '../cloud/account.ts';

export function eligible(hostname: string, account: AccountRead['signedIn']): string | null {
  return hostname === 'staging.run.synthetos.com' && account?.canConnect && account.pendant === true
    ? account.subject : null;
}

/** Revalidate only this viewer. Do not alter the account or live session. */
export function guard(subject: string, admit: () => void, revoke: () => void) {
  let active = true;
  let admitted = false;
  let sequence = 0;
  const check = async () => {
    const current = ++sequence;
    let account = await readSession();
    if (!active || current !== sequence) return;
    if (account.failed) account = await readSession();
    if (!active || current !== sequence) return;
    if (eligible(location.hostname, account.signedIn) !== subject) return revoke();
    if (!admitted) {
      admitted = true;
      admit();
    }
  };
  const resume = () => {
    if (document.visibilityState === 'visible') void check();
  };
  const timer = setInterval(check, 30000);
  window.addEventListener('focus', resume);
  window.addEventListener('pagehide', revoke);
  document.addEventListener('visibilitychange', resume);
  void check();
  return () => {
    active = false;
    clearInterval(timer);
    window.removeEventListener('focus', resume);
    window.removeEventListener('pagehide', revoke);
    document.removeEventListener('visibilitychange', resume);
  };
}
