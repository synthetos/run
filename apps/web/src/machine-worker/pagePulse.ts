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
