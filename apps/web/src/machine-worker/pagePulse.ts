import type { WorkerLike } from './call.ts';

// Send visibility once at startup and on each transition. Only an open
// session needs a timer. Sequence numbers never repeat within a document.
export function startPagePulse(worker: WorkerLike, page: Pick<Document, 'hidden' | 'addEventListener'> = document) {
  let epoch = 0;
  let sequence = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const post = () => worker.postMessage({ kind: 'pagePulse', epoch, sequence: ++sequence, visible: !page.hidden }, []);
  page.addEventListener('visibilitychange', post);
  post();
  return (next: number, connected: boolean) => {
    if (!connected) {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
      return;
    }
    if (epoch === next && timer !== undefined) return;
    epoch = next;
    post();
    timer ??= setInterval(() => { if (!page.hidden) post(); }, 500);
  };
}

interface Listen<T extends string> { addEventListener(type: T, listener: (event: Event) => void): void }

/**
 * Tells the worker that its tab is being closed (restWitness.ts). Not when the page is only put aside, and not when the
 * page itself reloads or follows a link, which `navigation` announces first. Chrome announces nothing for its own
 * reload button and address bar: to the page they look like closing the tab (Chrome 159, tried 2027-01-01).
 *
 * A change of its own address during a reload makes Chrome report the reload as dropped and leave all the same. So the
 * last announcement counts for a while, whatever follows it. A saved file is announced too, and the page stays.
 */
const SELF_LEAVE_MS = 10_000;

export function tellLeaving(worker: WorkerLike, win: Listen<'pagehide'>, navigation: Listen<'navigate'> | undefined): void {
  if (navigation === undefined) return;
  let elsewhereAt = -Infinity;
  navigation.addEventListener('navigate', (event) => {
    const { destination, downloadRequest } = event as NavigateEvent;
    if (!destination.sameDocument && downloadRequest === null) elsewhereAt = Date.now();
  });
  win.addEventListener('pagehide', (event) => {
    if (Date.now() - elsewhereAt >= SELF_LEAVE_MS && !(event as PageTransitionEvent).persisted) worker.postMessage({ kind: 'pageLeaving' }, []);
  });
}
