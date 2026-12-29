import type { WorkerLike } from '../machine-worker/call.ts';

// One subscription per document, with the epoch from the worker's own snapshot.
export function startPagePulse(worker: WorkerLike, page: Pick<Document, 'hidden' | 'addEventListener'> = document): (epoch: number) => void {
  let epoch = 0;
  let sequence = 0;
  const post = () => worker.postMessage({ kind: 'pagePulse', epoch, sequence: ++sequence, visible: !page.hidden }, []);
  page.addEventListener('visibilitychange', post);
  post();
  setInterval(() => { if (!page.hidden) post(); }, 500);
  return next => {
    if (epoch === next) return;
    epoch = next;
    post();
  };
}
