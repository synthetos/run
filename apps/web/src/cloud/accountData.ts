import type { FetchLike } from './live.ts';

/** Capture the subject accepted by the document boundary once, including for
 * pagination, deferred cleanup and retries. The cookie alone authenticates.
 * Send this even while the Worker accepts older pages without it. */
export function accountDataFetch(subject: string, recheck: () => void, send: FetchLike = (url, init) => fetch(url, init)): FetchLike {
  return async (url, init) => {
    const headers = new Headers(init.headers);
    headers.set('X-Synthetos-Subject', subject);
    const response = await send(url, { ...init, headers });
    if (response.status === 409) {
      // Leave ordinary revision conflicts and file-in-use replies for their clients.
      const body = await response.clone().json().catch(() => null) as { error?: unknown } | null;
      if (body?.error === 'subject_mismatch') {
        if (!init.signal?.aborted) recheck();
        throw new DOMException('Sync stopped', 'AbortError');
      }
    }
    return response;
  };
}
