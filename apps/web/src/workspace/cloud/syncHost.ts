/** Keep storage wording and the sync mount on the same host policy. */
export function supportsAccountSync(hostname = typeof location === 'undefined' ? '' : location.hostname): boolean {
  return hostname === 'staging.run.synthetos.com' || ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

export const LOCAL_STORAGE_NOTE = 'Run saves your work in this browser for now. Account sync is coming.';
