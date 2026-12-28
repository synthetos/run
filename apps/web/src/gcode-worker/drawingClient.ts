import { createContext } from 'preact';
import type { WorkerLike } from './client.ts';
import type { DrawingRequest, DrawingResult } from './drawing.ts';

type Spawn = (() => WorkerLike) | null;
export const DrawingWorker = createContext<Spawn>(null);

/** Isolate drawing work from the live file and its outstanding preview requests. */
export function requestDrawing(spawn: Spawn, request: DrawingRequest, signal: AbortSignal): Promise<DrawingResult> {
  return new Promise((resolve, reject) => {
    if (!spawn || signal.aborted) throw new Error('Drawing unavailable');
    const worker = spawn() as unknown as Worker;
    const channel = new MessageChannel();
    function close() {
      signal.removeEventListener('abort', fail);
      channel.port1.close();
      worker.terminate();
    }
    function fail() {
      close();
      reject(new Error('Drawing unavailable'));
    }
    signal.addEventListener('abort', fail);
    worker.onerror = fail;
    channel.port1.onmessageerror = fail;
    channel.port1.onmessage = (event: MessageEvent<DrawingResult | null>) => {
      if (event.data === null) return fail();
      close();
      resolve(event.data);
    };
    try {
      worker.postMessage(request, [channel.port2]);
    } catch {
      fail();
    }
  });
}
