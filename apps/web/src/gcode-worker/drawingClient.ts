import { createContext } from 'preact';
import type { WorkerLike } from './client.ts';
import { OutlineError, parseOutline } from '../workspace/outline.ts';
import type { DrawingRequest, DrawingResult, OutlineReply } from './drawing.ts';

type Spawn = (() => WorkerLike) | null;
export const DrawingWorker = createContext<Spawn>(null);

/** Isolate drawing work from the live file and its outstanding preview requests. */
export function requestDrawing(spawn: Spawn, request: Extract<DrawingRequest, { type: 'topView' }>, signal: AbortSignal): Promise<DrawingResult>;
export function requestDrawing(spawn: Spawn, request: Extract<DrawingRequest, { type: 'outline' }>, signal: AbortSignal): Promise<OutlineReply>;
export function requestDrawing(spawn: Spawn, request: DrawingRequest, signal: AbortSignal): Promise<DrawingResult | OutlineReply> {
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
    channel.port1.onmessage = (event: MessageEvent<DrawingResult | OutlineReply | null>) => {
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

export async function readOutline(spawn: Spawn, name: string, file: Blob, signal = new AbortController().signal) {
  // A browser without the trusted worker factory cannot own a live port.
  if (!spawn) return parseOutline(name, await file.text());
  const reply = await requestDrawing(spawn, { type: 'outline', name, file }, signal);
  if ('parsed' in reply) return reply.parsed;
  if (reply.error === null) throw new Error('Drawing unavailable');
  throw new OutlineError(reply.error);
}
