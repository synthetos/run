/**
 * Bench only: the page hands its wire transcript (the Console tab's lines) to
 * the bench server's `/console` route whenever it changes, so the owner or an
 * agent on this computer can read a session's traffic without the browser
 * (owner request, 2026-11-03). Read-only on the session: it only asks the
 * worker for the transcript it already keeps. Nothing here touches the
 * network itself: the post is injected (cloud/benchIndex.ts), and the entry
 * starts this only on the bench channel.
 */

export interface ConsoleFeedDeps {
  /** The worker's transcript as JSONL, or null when no link has opened. */
  readonly read: () => Promise<string | null>;
  /** Posts the transcript; false means a transient failure. */
  readonly post: (jsonl: string) => Promise<boolean | 'too-large'>;
  readonly setInterval: (fn: () => void, ms: number) => unknown;
  readonly clearInterval: (handle: unknown) => void;
}

export const CONSOLE_FEED_INTERVAL_MS = 2000;

/** Starts the feed; returns a function that stops it. One read at a time; a transcript is posted again only after it changed or a post failed. */
export function watchConsoleFeed(deps: ConsoleFeedDeps, intervalMs: number = CONSOLE_FEED_INTERVAL_MS): () => void {
  let posted: string | null = null;
  let busy = false;
  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    posted = null;
    deps.clearInterval(handle);
  };
  const tick = (): void => {
    if (stopped || busy) return;
    busy = true;
    void deps
      .read()
      .then(async (jsonl) => {
        if (stopped || jsonl === null || jsonl === posted) return;
        const result = await deps.post(jsonl);
        // The transcript only grows. Stop exporting it for this page, including reads.
        if (result === 'too-large') stop();
        else if (result && !stopped) posted = jsonl;
      })
      .catch(() => undefined)
      .finally(() => {
        busy = false;
      });
  };
  const handle = deps.setInterval(tick, intervalMs);
  return stop;
}
