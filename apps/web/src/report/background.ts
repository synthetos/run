import type { WorkerLike } from '../gcode-worker/client.ts';
import { prepareReportWork, type Prepared, type ReportWork } from './preparation.ts';
import type { transcriptExcerpt } from './collect.ts';

export type Spawn = (() => WorkerLike) | null | undefined;
export type Tail = ReturnType<typeof transcriptExcerpt>;
type Answer = { file: Prepared; zip: Blob; tail: Tail };

/** Use a fresh instance of the trusted preview worker. Never replace a job's live preview. */
export function background<K extends ReportWork['job']>(spawn: Spawn, work: ReportWork & { job: K }, signal?: AbortSignal): Promise<Answer[K]> {
  if (!spawn && work.job === 'zip' && !signal?.aborted) return prepareReportWork(work) as Promise<Answer[K]>;
  return new Promise((resolve, reject) => {
    if (!spawn || signal?.aborted) throw new Error('Worker unavailable');
    const worker = spawn() as unknown as Worker;
    const channel = new MessageChannel();
    function finish(): void {
      channel.port1.close();
      worker.terminate();
      signal?.removeEventListener('abort', fail);
    }
    function fail(): void {
      finish();
      reject(new Error('Report preparation interrupted.'));
    }
    signal?.addEventListener('abort', fail);
    worker.onerror = fail;
    channel.port1.onmessageerror = fail;
    channel.port1.onmessage = (event: MessageEvent<Answer[K] | null>) => {
      if (event.data === null) return fail();
      finish();
      resolve(event.data);
    };
    try {
      worker.postMessage({ type: 'report', work }, [channel.port2]);
    } catch {
      fail();
    }
  });
}
