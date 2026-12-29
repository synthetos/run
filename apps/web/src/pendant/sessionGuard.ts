import type { AccountRead } from '../cloud/account.ts';

export function eligible(hostname: string, account: AccountRead['signedIn']): string | null {
  return hostname === 'staging.run.synthetos.com' && account?.canConnect && account.pendant === true
    ? account.subject : null;
}
