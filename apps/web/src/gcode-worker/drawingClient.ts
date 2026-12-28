import { createContext } from 'preact';
import type { WorkerLike } from './client.ts';
import { OutlineError, parseOutline } from '../workspace/outline.ts';
import { topView, type TopView, type DrawingRequest, type DrawingResult, type OutlineReply } from './drawing.ts';

type Spawn = (() => WorkerLike) | null;
export const DrawingWorker = createContext<Spawn>(null);

/** Isolate drawing work from the live file and its outstanding preview requests. */
function requestDrawing(worker: Worker, request: Extract<DrawingRequest, { type: 'topView' }>, signal: AbortSignal): Promise<DrawingResult>;
function requestDrawing(worker: Worker, request: Extract<DrawingRequest, { type: 'outline' }>, signal: AbortSignal): Promise<OutlineReply>;
function requestDrawing(worker: Worker, request: DrawingRequest, signal: AbortSignal): Promise<DrawingResult | OutlineReply> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) throw new Error('Drawing unavailable');
    const channel = new MessageChannel();
    function close() {
      signal.removeEventListener('abort', fail);
      channel.port1.close();
      worker.onerror = null;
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
  const worker = spawn() as unknown as Worker;
  try {
    const reply = await requestDrawing(worker, { type: 'outline', name, file }, signal);
    if ('parsed' in reply) return reply.parsed;
    if (reply.error === null) throw new Error('Drawing unavailable');
    throw new OutlineError(reply.error);
  } finally {
    worker.terminate();
  }
}

/** One in-flight request and at most one pending replacement per figure. */
export function drawingQueue(spawn: Spawn) {
  const lifetime = new AbortController();
  let worker: Worker | undefined;
  let running = false;
  let pending: (() => Promise<void>) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let version = 0;

  function discardWorker() {
    worker?.terminate();
    worker = undefined;
  }

  function drain() {
    if (running || !pending || timer !== undefined) return;
    const run = pending;
    pending = undefined;
    running = true;
    void run().finally(() => {
      running = false;
      drain();
    });
  }

  async function compute(input: TopView) {
    if (!spawn) return topView(input);
    worker ??= spawn() as unknown as Worker;
    return requestDrawing(worker, { type: 'topView', input }, lifetime.signal);
  }

  return {
    replace(input: TopView, finish: (data: DrawingResult | null) => void) {
      const ticket = ++version;
      pending = async () => {
        const result = await compute(input).catch(() => {
          discardWorker();
          return null;
        });
        if (version === ticket) finish(result);
      };
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        drain();
      }, ticket === 1 ? 0 : 60);
    },
    close() {
      version++;
      clearTimeout(timer);
      pending = undefined;
      lifetime.abort();
      discardWorker();
    },
  };
}
